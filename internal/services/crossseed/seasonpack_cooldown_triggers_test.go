// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"encoding/base64"
	"fmt"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/packoutcome"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/pkg/stringutils"
)

func TestLibraryScanSourceWaitsOutAnRSSCooldown(t *testing.T) {
	t.Parallel()
	r := newCooldownRig(t)
	r.rss(t, cooldownPack, cooldownPackTorrent(t, cooldownPack, cooldownPiece), "")
	require.Equal(t, 1, r.tries())

	restyled := "Harbor Lights S02 1080p WEB DD+ 5.1 H264-LUMA"
	waited := r.sourceSearch(t, triggerSeededSearch, restyled, cooldownPackTorrent(t, restyled, 2*cooldownPiece))
	require.Equal(t, 1, r.tries(), "the Trigger waits out the cooldown that RSS started")
	require.Equal(t, models.CrossSeedSearchResultStatusSkipped, waited.Status, "a pack that waits is a skip, not a failure")
	require.Equal(t, seasonPackWaitMessage(restyled), waited.Message)
	require.Equal(t, runresult.SeasonPackCooldown.String(), waited.Reason, "the run dialog says the pack waits for its cooldown")

	r.age(t, 12*time.Hour+time.Minute)
	r.sourceSearch(t, triggerSeededSearch, restyled, cooldownPackTorrent(t, restyled, 2*cooldownPiece))
	require.Equal(t, 2, r.tries(), "the Trigger tries the pack once the cooldown ends")
}

type goesAhead struct {
	name string
	run  func(t *testing.T, r *cooldownRig, torrent []byte)
}

func triggersThatGoAhead() []goesAhead {
	return []goesAhead{
		{name: "autobrr apply without a torrent name", run: func(t *testing.T, r *cooldownRig, torrent []byte) {
			_, err := r.svc.AutobrrApply(t.Context(), &AutobrrApplyRequest{TorrentData: base64.StdEncoding.EncodeToString(torrent), InstanceIDs: []int{r.instance.ID}})
			require.NoError(t, err)
		}},
		{name: "interactive apply", run: func(t *testing.T, r *cooldownRig, torrent []byte) {
			r.listings++
			source := r.held[0]
			match := TorrentSearchResult{
				Indexer:     "Example",
				IndexerID:   10,
				Title:       cooldownPack,
				GUID:        fmt.Sprintf("interactive-%d", r.listings),
				DownloadURL: r.torznab.serve(fmt.Sprintf("interactive-%d.torrent", r.listings), torrent),
				SearchDecision: searchDecisionProvenance{Class: searchCandidateClassStrict}.
					bindSource(r.instance.ID, mustParseHash(t, source.Hash)),
			}
			r.svc.cacheSearchResults(r.instance.ID, source.Hash, []TorrentSearchResult{match})
			_, err := r.svc.ApplyTorrentSearchResults(t.Context(), r.instance.ID, mustParseHash(t, source.Hash), &ApplyTorrentSearchRequest{
				Selections: []TorrentSearchSelection{{IndexerID: 10, Indexer: "Example", DownloadURL: match.DownloadURL, Title: match.Title, GUID: match.GUID}},
			})
			require.NoError(t, err)
		}},
	}
}

func TestWebhookAndInteractiveApplyGoAheadDuringACooldown(t *testing.T) {
	t.Parallel()
	for _, trigger := range triggersThatGoAhead() {
		t.Run(trigger.name, func(t *testing.T) {
			t.Parallel()
			r := newCooldownRig(t)
			pack := cooldownPackTorrent(t, cooldownPack, cooldownPiece)
			r.rss(t, cooldownPack, pack, "")
			require.Equal(t, 1, r.tries())

			trigger.run(t, r, pack)
			require.Equal(t, 2, r.tries(), "the Trigger asks the season pack add during the cooldown")
		})
	}
}

func TestWebhookAndInteractiveApplyStartACooldownOnFailure(t *testing.T) {
	t.Parallel()
	for _, trigger := range triggersThatGoAhead() {
		t.Run(trigger.name, func(t *testing.T) {
			t.Parallel()
			r := newCooldownRig(t)
			trigger.run(t, r, cooldownPackTorrent(t, cooldownPack, cooldownPiece))
			require.Equal(t, 1, r.tries())

			requireWaitedOut(t, r.rss(t, cooldownPack, cooldownPackTorrent(t, cooldownPack, 2*cooldownPiece), ""), cooldownPack)
			require.Equal(t, 1, r.tries(), "RSS waits out the cooldown that the Trigger started")
		})
	}
}

func (r *cooldownRig) seasonGroupSearch(t *testing.T, results []jackett.SearchResult) *searchRunState {
	t.Helper()
	instances, err := models.NewInstanceStore(r.db, make([]byte, 32))
	require.NoError(t, err)
	if _, err := instances.Get(t.Context(), r.instance.ID); err != nil {
		stored, err := instances.Create(t.Context(), r.instance.Name, "http://127.0.0.1:8080", "user", "pass", nil, nil, false, nil)
		require.NoError(t, err)
		require.Equal(t, r.instance.ID, stored.ID)
	}
	run, err := r.store.CreateSearchRun(t.Context(), &models.CrossSeedSearchRun{
		InstanceID:      r.instance.ID,
		Status:          models.CrossSeedSearchRunStatusRunning,
		StartedAt:       time.Now().UTC(),
		IndexerIDs:      []int{},
		IntervalSeconds: 60,
		CooldownMinutes: 720,
	})
	require.NoError(t, err)
	opts := SearchRunOptions{InstanceID: r.instance.ID, CooldownMinutes: 720, EnsembleSeasonSearch: true,
		triggerDefaults: defaultsFor(triggerSeededSearch, r.settings)}
	state := &searchRunState{history: &collectedResults{}, run: run, opts: opts, resolvedTorznabIndexerIDs: []int{10}}
	key := ensembleGroupKey{normalizedTitle: stringutils.NewDefaultNormalizer().Normalize("Harbor Lights"), season: 2}
	group := &qbt.Torrent{Hash: ensembleSeasonPseudoHash(key), Name: "Harbor Lights S02", Progress: 1}
	r.svc.applyEnsembleSearchResults(t.Context(), state, searchCandidate{&searchSource{instanceID: r.instance.ID}, group}, key, "query", &jackett.SearchResponse{Results: results}, time.Now().UTC())
	return state
}

func (r *cooldownRig) groupListing(t *testing.T, title, guid string, torrent []byte, listingHash string) jackett.SearchResult {
	t.Helper()
	return jackett.SearchResult{
		Indexer:     "Example",
		IndexerID:   10,
		Title:       title,
		GUID:        guid,
		DownloadURL: r.torznab.serve(guid, torrent),
		Size:        3 << 30,
		InfoHashV1:  listingHash,
	}
}

func TestLibraryScanExplainsPackBlockedAfterDownload(t *testing.T) {
	t.Parallel()
	pack := cooldownPackTorrent(t, cooldownPack, cooldownPiece)
	r := newCooldownRigWithBlocklist(t, blocklistWithPack(t, base64.StdEncoding.EncodeToString(pack)))
	state := r.seasonGroupSearch(t, []jackett.SearchResult{r.groupListing(t, cooldownPack, "blocked", pack, "")})
	results := searchResultsOf(state)
	require.Len(t, results, 1)
	require.Equal(t, runresult.NoMatch, results[0].Reason)
	require.Equal(t, "season pack on the blocklist", results[0].Detail)
}

func TestLibraryScanSeasonGroupSearchSkipsAWaitingPackWithoutUsingATry(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name          string
		outcome       packoutcome.Outcome
		blocked       bool
		wantDownloads []string
	}{
		{name: "a release cooldown skips before the download", outcome: packoutcome.TooFewUsableEpisodes, wantDownloads: []string{"fresh-a", "fresh-b", "fresh-c"}},
		{name: "a Skip recheck hold skips before the download", outcome: packoutcome.NeedsRecheck, wantDownloads: []string{"fresh-a", "fresh-b", "fresh-c"}},
		{name: "a pack blocked on every instance found after the download uses no try", blocked: true, wantDownloads: []string{"cooled", "fresh-a", "fresh-b", "fresh-c"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			cooled := cooldownPackTorrent(t, cooldownPack, cooldownPiece)
			var blocklist *models.CrossSeedBlocklistStore
			if tt.blocked {
				blocklist = blocklistWithPack(t, base64.StdEncoding.EncodeToString(cooled))
			}
			r := newCooldownRigWithBlocklist(t, blocklist)
			r.settings.SkipRecheck = true
			if !tt.blocked {
				r.failWith(seasonPackApplyResult{outcome: tt.outcome})
				r.rss(t, cooldownPack, cooled, "")
			}
			tries := r.tries()
			r.torznab = newTorznabServer(t, 10)
			r.svc.jackettService = r.torznab.jackett

			fresh := []string{
				"Harbor.Lights.S02.720p.WEB.H264-ALDER",
				"Harbor.Lights.S02.2160p.WEB.H265-BIRCH",
				"Harbor.Lights.S02.1080p.BluRay.x264-CEDAR",
			}
			results := make([]jackett.SearchResult, 0, 1+len(fresh))
			results = append(results, r.groupListing(t, cooldownPack, "cooled", cooled, ""))
			for i, name := range fresh {
				guid := fmt.Sprintf("fresh-%c", 'a'+i)
				results = append(results, r.groupListing(t, name, guid, cooldownPackTorrent(t, name, cooldownPiece), ""))
			}
			r.seasonGroupSearch(t, results)

			require.Equal(t, tt.wantDownloads, r.torznab.downloads())
			require.Equal(t, tries, r.tries(), "the waiting pack never reaches the season pack add")
		})
	}
}

func TestLibraryScanSeasonGroupSearchTriesAnotherCopyOfAHeldTorrent(t *testing.T) {
	t.Parallel()
	for _, tt := range []struct {
		name          string
		listsHash     bool
		wantDownloads []string
	}{
		{name: "a listing with the held hash", listsHash: true, wantDownloads: []string{"other"}},
		{name: "a held torrent found after the download", wantDownloads: []string{"cooled", "other"}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			r := newCooldownRig(t)
			r.failWith(seasonPackApplyResult{outcome: packoutcome.LayoutMismatch})
			cooled := cooldownPackTorrent(t, cooldownPack, cooldownPiece)
			r.rss(t, cooldownPack, cooled, "")
			tries := r.tries()
			r.torznab = newTorznabServer(t, 10)
			r.svc.jackettService = r.torznab.jackett

			listingHash := ""
			if tt.listsHash {
				listingHash = torrentHashOf(t, cooled)
			}
			r.seasonGroupSearch(t, []jackett.SearchResult{
				r.groupListing(t, cooldownPack, "cooled", cooled, listingHash),
				r.groupListing(t, cooldownPack, "other", cooldownPackTorrent(t, cooldownPack, 2*cooldownPiece), ""),
			})

			require.Equal(t, tt.wantDownloads, r.torznab.downloads())
			require.Equal(t, tries+1, r.tries(), "a torrent hold lets another torrent of the release be tried")
		})
	}
}

func TestLibraryScanSourceTriesASeasonNamedByARomanNumeralAgainOnceMoreEpisodesAreUsable(t *testing.T) {
	t.Parallel()
	const listing = "Harbor.Lights.II.1080p.WEB.DDP5.1.H264-LUMA"
	files := make([]string, 0, 10)
	for episode := 1; episode <= 10; episode++ {
		files = append(files, fmt.Sprintf("Harbor.Lights.S02E%02d.1080p.WEB.DDP5.1.H264-LUMA.mkv", episode))
	}
	r := newCooldownRig(t)
	search := func(pieceLength int64) models.CrossSeedSearchResult {
		return r.sourceSearch(t, triggerSeededSearch, listing, createTestTorrent(t, listing, files, pieceLength))
	}

	search(cooldownPiece)
	require.Equal(t, 1, r.tries())
	require.Equal(t, seasonPackWaitMessage(listing), search(2*cooldownPiece).Message)
	require.Equal(t, 1, r.tries())

	r.hold("Harbor.Lights.S02E04.1080p.WEB.DDP5.1.H264-LUMA")
	search(4 * cooldownPiece)
	require.Equal(t, 2, r.tries(), "more Usable episodes end the wait")
}
