// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/packoutcome"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/internal/testutil/logbudget"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

const (
	cooldownPack    = "Harbor.Lights.S02.1080p.WEB.DDP5.1.H264-LUMA"
	cooldownEpisode = "Harbor.Lights.S02E03.1080p.WEB.DDP5.1.H264-LUMA"
	cooldownPiece   = 16384
)

type cooldownRig struct {
	svc      *Service
	db       *database.DB
	store    *models.CrossSeedStore
	add      *seasonPackAddStandIn
	torznab  *torznabServer
	instance *models.Instance
	settings *models.CrossSeedAutomationSettings
	held     []qbt.Torrent

	mu       sync.Mutex
	outcome  seasonPackApplyResult
	listings int
}

func newCooldownRig(t *testing.T) *cooldownRig {
	t.Helper()
	return newCooldownRigWithBlocklist(t, nil)
}

func newCooldownRigWithBlocklist(t *testing.T, blocklist *models.CrossSeedBlocklistStore) *cooldownRig {
	t.Helper()
	instance := &models.Instance{ID: 1, Name: "main", IsActive: true, HasLocalFilesystemAccess: true, UseHardlinks: true, HardlinkBaseDir: t.TempDir()}
	settings := models.DefaultCrossSeedAutomationSettings()
	settings.SeasonPackAutomationEnabled = true
	settings.FindIndividualEpisodes = true
	settings.TargetInstanceIDs = []int{instance.ID}
	db := testdb.NewMigratedSQLite(t, "crossseed-season-pack-cooldown")
	store, err := models.NewCrossSeedStore(db, make([]byte, 32))
	require.NoError(t, err)
	r := &cooldownRig{db: db, store: store, torznab: newTorznabServer(t, 10), instance: instance, settings: settings}
	r.outcome = seasonPackApplyResult{outcome: packoutcome.TooFewUsableEpisodes, instanceID: instance.ID}
	r.add = newSeasonPackAddStandIn(func(context.Context, seasonPackRequest) (*seasonPackApplyResult, error) {
		r.mu.Lock()
		defer r.mu.Unlock()
		outcome := r.outcome
		return &outcome, nil
	})
	r.svc = testService(t, Parts{
		Sync:           newFakeSyncManager(instance, nil, nil),
		Instances:      &fakeInstanceStore{instances: map[int]*models.Instance{instance.ID: instance}},
		CrossSeedStore: store,
		Blocklist:      blocklist,
		Torznab:        r.torznab.jackett,
		Settings:       fixedSettings{settings: settings},
	})
	realInjection(r.svc).seasonPackAdd = r.add
	r.hold(cooldownEpisode, "Harbor.Lights.S02E03.1080p.WEB.DDP5.1.H264-KESTREL")
	return r
}

func (r *cooldownRig) hold(names ...string) {
	r.held = r.holdOn(r.instance, names...)
}

func (r *cooldownRig) holdOn(instance *models.Instance, names ...string) []qbt.Torrent {
	sm := r.svc.syncManager.(*fakeSyncManager)
	held := sm.all[instance.ID]
	for _, name := range names {
		torrent := qbt.Torrent{Hash: fakeHash(name), Name: name, Progress: 1, Size: 1 << 30}
		held = append(held, torrent)
		sm.files[torrent.Hash] = qbt.TorrentFiles{{Name: name + ".mkv", Size: torrent.Size}}
	}
	sm.all[instance.ID] = held
	sm.cached[instance.ID] = buildCrossInstanceViews(instance, held)
	return held
}

func (r *cooldownRig) failWith(outcome seasonPackApplyResult) {
	r.mu.Lock()
	defer r.mu.Unlock()
	outcome.instanceID = r.instance.ID
	r.outcome = outcome
}

func (r *cooldownRig) tries() int {
	return len(r.add.Requests())
}

func (r *cooldownRig) age(t *testing.T, d time.Duration) {
	t.Helper()
	_, err := r.db.ExecContext(t.Context(), "UPDATE cross_seed_season_pack_cooldowns SET failed_at = ?", time.Now().UTC().Add(-d))
	require.NoError(t, err)
}

func cooldownPackTorrent(t *testing.T, name string, pieceLength int64) []byte {
	t.Helper()
	marker := ".S02."
	if !strings.Contains(name, marker) {
		marker = " S02 "
	}
	files := make([]string, 0, 10)
	for episode := 1; episode <= 10; episode++ {
		files = append(files, strings.Replace(name, marker, fmt.Sprintf("%sS02E%02d%s", marker[:1], episode, marker[len(marker)-1:]), 1)+".mkv")
	}
	return createTestTorrent(t, name, files, pieceLength)
}

func torrentHashOf(t *testing.T, torrent []byte) string {
	t.Helper()
	meta, err := ParseTorrentMetadataWithInfo(torrent)
	require.NoError(t, err)
	return meta.HashV1.String()
}

type rssOutcome struct {
	status  models.CrossSeedFeedItemStatus
	reason  string
	skipped int
}

func (r *cooldownRig) rss(t *testing.T, title string, torrent []byte, listingHash string) rssOutcome {
	t.Helper()
	r.listings++
	guid := fmt.Sprintf("listing-%d", r.listings)
	run := &rssRun{CrossSeedRun: &models.CrossSeedRun{}}
	status, _, err := r.svc.processAutomationCandidate(t.Context(), run, r.settings, nil, jackett.SearchResult{
		Indexer:     "Example",
		IndexerID:   10,
		Title:       title,
		DownloadURL: r.torznab.serve(guid+".torrent", torrent),
		GUID:        guid,
		Size:        3 << 30,
		InfoHashV1:  listingHash,
	}, AutomationRunOptions{}, map[int]jackett.EnabledIndexerInfo{})
	require.NoError(t, err)
	out := rssOutcome{status: status, skipped: run.CandidatesSkipped}
	if len(run.Results) > 0 {
		out.reason = run.Results[len(run.Results)-1].Reason.Code()
	}
	return out
}

func (r *cooldownRig) downloads() int {
	return len(r.torznab.downloads())
}

func requireWaitedOut(t *testing.T, out rssOutcome, title string) {
	t.Helper()
	require.Equal(t, models.CrossSeedFeedItemStatusSkipped, out.status)
	require.Equal(t, runresult.SeasonPackCooldown.Code(), out.reason)
}

func TestRSS_AnAddedPackStartsNoCooldown(t *testing.T) {
	t.Parallel()
	r := newCooldownRig(t)
	r.failWith(seasonPackApplyResult{outcome: packoutcome.Applied})
	pack := cooldownPackTorrent(t, cooldownPack, cooldownPiece)
	r.rss(t, cooldownPack, pack, "")
	r.rss(t, cooldownPack, pack, torrentHashOf(t, pack))
	require.Equal(t, 2, r.tries())
}

func TestRSS_APackWhoseTorrentNameDiffersFromTheListingIsNotTriedAgain(t *testing.T) {
	t.Parallel()
	r := newCooldownRig(t)
	pack := cooldownPackTorrent(t, "Harbor.Lights.S02.1080p.WEB.DDP5.1.H264", cooldownPiece)
	r.rss(t, cooldownPack, pack, "")
	require.Equal(t, 1, r.tries())

	r.rss(t, cooldownPack, pack, "")
	require.Equal(t, 1, r.tries(), "the season pack add asks under the torrent name after the download")
}

func TestRSS_AfterADriftedPackOnlyTheSameReleaseWaits(t *testing.T) {
	t.Parallel()
	restyled := "Harbor Lights S02 1080p WEB DD+ 5.1 H264-LUMA"
	tests := []struct {
		name      string
		listing   string
		hold      []string
		grow      []string
		age       time.Duration
		wantTried bool
	}{
		{name: "a restyled listing of the same release waits", listing: restyled},
		{name: "a REPACK is tried", listing: "Harbor.Lights.S02.REPACK.1080p.WEB.DDP5.1.H264-LUMA", hold: []string{"Harbor.Lights.S02E03.REPACK.1080p.WEB.DDP5.1.H264-LUMA"}, wantTried: true},
		{name: "the same season from another group is tried", listing: "Harbor.Lights.S02.1080p.WEB.DDP5.1.H264-KESTREL", wantTried: true},
		{name: "the release is tried again after 12 hours", listing: cooldownPack, age: 12*time.Hour + time.Minute, wantTried: true},
		{name: "the release is tried again once more episodes are usable", listing: cooldownPack, grow: []string{"Harbor.Lights.S02E04.1080p.WEB.DDP5.1.H264-LUMA"}, wantTried: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			r := newCooldownRig(t)
			r.hold(tt.hold...)
			first := r.rss(t, cooldownPack, cooldownPackTorrent(t, cooldownPack, cooldownPiece), "")
			require.Equal(t, 1, r.tries(), first.reason)
			r.age(t, tt.age)
			r.hold(tt.grow...)

			out := r.rss(t, tt.listing, cooldownPackTorrent(t, tt.listing, 2*cooldownPiece), "")
			if tt.wantTried {
				require.Equal(t, 2, r.tries(), out.reason)
				require.Equal(t, tt.listing, r.add.Requests()[1].name)
				return
			}
			require.Equal(t, 1, r.tries())
			require.Equal(t, 1, r.downloads(), "a waiting pack is not downloaded")
			requireWaitedOut(t, out, tt.listing)
			require.Equal(t, 1, out.skipped, "the run counts the waiting pack as skipped")
		})
	}
}

func TestRSS_WarnsAndRetriesWhenSavingThePackCooldownFails(t *testing.T) {
	r := newCooldownRig(t)
	pack := cooldownPackTorrent(t, cooldownPack, cooldownPiece)
	_, err := r.db.ExecContext(t.Context(), `CREATE TRIGGER refuse_cooldown BEFORE INSERT ON cross_seed_season_pack_cooldowns
		BEGIN SELECT RAISE(ABORT, 'cooldown write refused'); END`)
	require.NoError(t, err)

	attempt := func() logbudget.Lines {
		return logbudget.CountWhere(t, func(line string) bool {
			return strings.Contains(line, `"level":"warn"`) && strings.Contains(line, cooldownPack) && strings.Contains(line, `"reason":"drifted"`)
		}, func() { r.rss(t, cooldownPack, pack, "") })
	}
	require.NotEmpty(t, attempt(), "the warning identifies the pack and the failed assembly")

	_, err = r.db.ExecContext(t.Context(), "DROP TRIGGER refuse_cooldown")
	require.NoError(t, err)
	require.Empty(t, attempt(), "saving the cooldown on retry clears the warning")
	require.Equal(t, 2, r.tries())
	requireWaitedOut(t, r.rss(t, cooldownPack, pack, ""), cooldownPack)
}

func TestRSS_AReleaseCooldownTracksTheMostEpisodesOnOneInstance(t *testing.T) {
	t.Parallel()
	r := newCooldownRig(t)
	other := cloneFakeInstance(r.instance)
	other.ID, other.Name = 2, "second"
	r.svc.instanceStore.(*fakeInstanceStore).instances[other.ID] = other
	r.settings.TargetInstanceIDs = append(r.settings.TargetInstanceIDs, other.ID)
	r.holdOn(other, "Harbor.Lights.S02E06.1080p.WEB.DDP5.1.H264-LUMA")
	r.add.script = func(context.Context, seasonPackRequest) (*seasonPackApplyResult, error) {
		if r.tries() == 1 {
			r.holdOn(other, "Harbor.Lights.S02E07.1080p.WEB.DDP5.1.H264-LUMA")
		}
		return &seasonPackApplyResult{outcome: packoutcome.TooFewUsableEpisodes, instanceID: r.instance.ID}, nil
	}

	pack := cooldownPackTorrent(t, cooldownPack, cooldownPiece)
	r.rss(t, cooldownPack, pack, "")
	release := r.svc.listingSeasonPack(t.Context(), cooldownPack, "", "", r.settings.TargetInstanceIDs).release
	saved, found, err := r.store.GetSeasonPackCooldown(t.Context(), models.SeasonPackCooldownRelease, release)
	require.NoError(t, err)
	require.True(t, found)
	require.Equal(t, 2, saved.UsableEpisodes, "one episode arrived while assembly was running")

	r.hold("Harbor.Lights.S02E04.1080p.WEB.DDP5.1.H264-LUMA")
	requireWaitedOut(t, r.rss(t, cooldownPack, pack, ""), cooldownPack)
	require.Equal(t, 1, r.tries(), "two instances tied at two episodes")
	require.Equal(t, 1, r.downloads())

	r.hold("Harbor.Lights.S02E05.1080p.WEB.DDP5.1.H264-LUMA")
	r.rss(t, cooldownPack, pack, "")
	require.Equal(t, 2, r.tries(), "one instance now has three episodes")
	require.Equal(t, 2, r.downloads())
}

func TestRSS_AnotherFailedPackKeepsAWaitingPackWaiting(t *testing.T) {
	t.Parallel()
	r := newCooldownRig(t)
	r.rss(t, cooldownPack, cooldownPackTorrent(t, cooldownPack, cooldownPiece), "")
	other := "Harbor.Lights.S02.1080p.WEB.DDP5.1.H264-KESTREL"
	r.rss(t, other, cooldownPackTorrent(t, other, cooldownPiece), "")
	require.Equal(t, 2, r.tries(), "the same season from another group is tried")

	requireWaitedOut(t, r.rss(t, cooldownPack, cooldownPackTorrent(t, cooldownPack, 2*cooldownPiece), ""), cooldownPack)
	require.Equal(t, 2, r.tries(), "recording one failure keeps the cooldowns that have not ended")
}

func TestRSS_ATorrentCooldownHoldsOnlyThatTorrent(t *testing.T) {
	t.Parallel()
	r := newCooldownRig(t)
	r.failWith(seasonPackApplyResult{outcome: packoutcome.AlreadyExists})
	failed := cooldownPackTorrent(t, cooldownPack, cooldownPiece)
	r.rss(t, cooldownPack, failed, "")
	require.Equal(t, 1, r.tries())

	requireWaitedOut(t, r.rss(t, cooldownPack, failed, torrentHashOf(t, failed)), cooldownPack)
	require.Equal(t, 1, r.downloads(), "a listing that names the held torrent is not downloaded")

	r.rss(t, cooldownPack, failed, "")
	require.Equal(t, 2, r.downloads())
	require.Equal(t, 1, r.tries(), "the season pack add asks again once the torrent is read")

	r.rss(t, cooldownPack, cooldownPackTorrent(t, cooldownPack, 2*cooldownPiece), "")
	require.Equal(t, 2, r.tries(), "another torrent of the same release is tried")

	r.age(t, 12*time.Hour+time.Minute)
	r.rss(t, cooldownPack, failed, torrentHashOf(t, failed))
	require.Equal(t, 3, r.tries(), "the torrent is tried again after 12 hours")
}

func TestRSS_APackWithNoPlayableFilesIsHeldForGood(t *testing.T) {
	t.Parallel()
	r := newCooldownRig(t)
	r.failWith(seasonPackApplyResult{outcome: packoutcome.NoPlayableEpisodes, message: seasonPackNoEpisodeFiles})
	pack := cooldownPackTorrent(t, cooldownPack, cooldownPiece)
	require.Equal(t, models.CrossSeedFeedItemStatusProcessed, r.rss(t, cooldownPack, pack, "").status)
	require.Equal(t, 1, r.tries())

	r.age(t, 30*24*time.Hour)
	out := r.rss(t, cooldownPack, pack, torrentHashOf(t, pack))
	require.Equal(t, models.CrossSeedFeedItemStatusProcessed, out.status, "the feed item of a pack held for good is processed")
	require.Equal(t, runresult.SeasonPackCooldown.Code(), out.reason)
	require.Equal(t, 1, r.downloads())

	require.Equal(t, models.CrossSeedFeedItemStatusProcessed, r.rss(t, cooldownPack, pack, "").status)
	require.Equal(t, 1, r.tries(), "a pack held for good never reaches the season pack add again")

	for _, waiting := range []trigger{triggerSeededSearch, triggerCompletion} {
		r.sourceSearch(t, waiting, cooldownPack, pack)
	}
	require.Equal(t, 1, r.tries(), "the Library Scan and completion never try a pack held for good")
}

func TestRSS_AnInvalidTorrentWithPlayableFilesStartsNoCooldown(t *testing.T) {
	t.Parallel()
	r := newCooldownRig(t)
	r.failWith(seasonPackApplyResult{outcome: packoutcome.UnreadableTorrent, message: "torrent could not be decoded"})
	pack := cooldownPackTorrent(t, cooldownPack, cooldownPiece)
	r.rss(t, cooldownPack, pack, "")
	r.rss(t, cooldownPack, pack, torrentHashOf(t, pack))
	require.Equal(t, 2, r.tries())
}

func TestRSS_ADirectCrossSeedOfAWaitingPackIsStillAdded(t *testing.T) {
	t.Parallel()
	r := newCooldownRig(t)
	pack := cooldownPackTorrent(t, cooldownPack, cooldownPiece)
	r.rss(t, cooldownPack, pack, "")
	require.Equal(t, 1, r.tries())

	r.hold(cooldownPack)
	injection := newInjectionStandIn(func(context.Context, *CrossSeedRequest) (*CrossSeedResponse, error) {
		return &CrossSeedResponse{Success: true, Results: []InstanceCrossSeedResult{{InstanceID: r.instance.ID, InstanceName: r.instance.Name, Success: true, Status: runresult.Added}}}, nil
	})
	r.svc.injection = injection

	out := r.rss(t, cooldownPack, pack, torrentHashOf(t, pack))
	require.Equal(t, models.CrossSeedFeedItemStatusProcessed, out.status, out.reason)
	require.Len(t, injection.Requests(), 1, "a pack with a direct candidate is downloaded and added")
	require.Equal(t, 2, r.downloads())
}

func (r *cooldownRig) sourceSearch(t *testing.T, waiting trigger, title string, torrent []byte) models.CrossSeedSearchResult {
	t.Helper()
	return r.sourceSearchOn(t, waiting, r.instance.ID, r.held[0], title, torrent)
}

func (r *cooldownRig) sourceSearchOn(t *testing.T, waiting trigger, instanceID int, source qbt.Torrent, title string, torrent []byte) models.CrossSeedSearchResult {
	t.Helper()
	r.listings++
	match := TorrentSearchResult{
		Indexer:     "Example",
		IndexerID:   10,
		Title:       title,
		DownloadURL: r.torznab.serve(fmt.Sprintf("source-%d.torrent", r.listings), torrent),
		SearchDecision: searchDecisionProvenance{Class: searchCandidateClassStrict}.
			bindSource(instanceID, mustParseHash(t, source.Hash)),
	}
	entries, err := r.svc.applySourceSearchResults(t.Context(), instanceID, &source, &TorrentSearchResponse{Results: []TorrentSearchResult{match}}, defaultsFor(waiting, r.settings), time.Now().UTC())
	require.NoError(t, err)
	require.Len(t, entries, 1)
	return entries[0].result
}

func TestProcessAutomationCandidate_InvalidTorrentMarksFeedItemProcessed(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		results []InstanceCrossSeedResult
	}{
		{
			name: "with no_match instance result",
			results: []InstanceCrossSeedResult{
				{InstanceName: "Test", Success: false, Status: runresult.NoMatch},
			},
		},
		{
			name:    "with empty results",
			results: nil,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			ctx := t.Context()
			packTitle := "Show.Title.S01.1080p.WEB.H264-GRP"
			rig := newFilesCacheRig(t, stubTorrent(fakeHash("ep1"), "Show.Title.S01E01.1080p.WEB.H264-GRP", qbt.TorrentFiles{{Name: "Show.Title.S01E01.1080p.WEB.H264-GRP.mkv", Size: 1 << 30}}))
			instanceID := rig.instanceID
			indexerID := insertFeedTestIndexer(t, rig.db)
			store, err := models.NewCrossSeedStore(rig.db, make([]byte, 32))
			require.NoError(t, err)

			torznab := newTorznabServer(t, indexerID)
			packTorrent := createTestTorrent(t, packTitle, []string{"Show.Title.S01E01.1080p.WEB.H264-GRP.mkv"}, 16384)
			packURL := torznab.serve("pack.torrent", packTorrent)
			service := testService(t, Parts{
				Instances:      newOrderedInstanceStore(&models.Instance{ID: instanceID, Name: "Test", IsActive: true}),
				Sync:           rig.sm,
				CrossSeedStore: store,
				Torznab:        torznab.jackett,
			})
			service.injection = newInjectionStandIn(func(_ context.Context, req *CrossSeedRequest) (*CrossSeedResponse, error) {
				require.True(t, req.waitsOutSeasonPackCooldown)
				results := make([]InstanceCrossSeedResult, len(tt.results))
				for i, r := range tt.results {
					r.InstanceID = instanceID
					results[i] = r
				}
				return &CrossSeedResponse{
					seasonPackTried:       true,
					seasonPackHeldForGood: true,
					Results:               results,
				}, nil
			})

			settings := &models.CrossSeedAutomationSettings{
				TargetInstanceIDs:           []int{instanceID},
				FindIndividualEpisodes:      true,
				SeasonPackAutomationEnabled: true,
			}
			run := &rssRun{CrossSeedRun: &models.CrossSeedRun{}}
			result := jackett.SearchResult{
				Indexer:     "Example",
				IndexerID:   indexerID,
				Title:       packTitle,
				DownloadURL: packURL,
				GUID:        "guid-invalid-pack",
				Size:        3 << 30,
			}

			status, infoHash, err := service.processAutomationCandidate(ctx, run, settings, nil, result, AutomationRunOptions{}, map[int]jackett.EnabledIndexerInfo{})
			require.NoError(t, err)
			require.Len(t, torznab.downloads(), 1)
			require.Equal(t, models.CrossSeedFeedItemStatusProcessed, status)
			require.Equal(t, 0, run.CandidatesFailed)
			require.Equal(t, 1, run.CandidatesSkipped)

			service.markFeedItem(ctx, result, "", status, infoHash)
			handled, storedStatus, err := store.HasProcessedFeedItem(ctx, result.GUID, result.IndexerID)
			require.NoError(t, err)
			require.True(t, handled)
			require.Equal(t, models.CrossSeedFeedItemStatusProcessed, storedStatus)
		})
	}
}
