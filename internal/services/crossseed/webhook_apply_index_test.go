// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent/syncowner"
	"github.com/autobrr/qui/internal/services/arr"
	"github.com/autobrr/qui/internal/testutil"
)

func TestAutobrrApplyAnnouncementHeldMatchesFullScan(t *testing.T) {
	t.Parallel()

	inst1 := &models.Instance{ID: 1, Name: "primary", IsActive: true}
	inst2 := &models.Instance{ID: 2, Name: "secondary", IsActive: true}

	strictSource := qbt.Torrent{Hash: fakeHash("ab-strict"), Name: "Harbor.Signal.S01E05.1080p.WEB-DL.H.264-KIRI", Size: 2_000_000, TotalSize: 2_000_000, Progress: 1, Category: "tv"}
	rescueSource := qbt.Torrent{Hash: fakeHash("ab-rescue"), Name: "Quiet.Meadow.S01E05.1080p.WEB-DL.H.264-VOLT", Size: 3_333_333, TotalSize: 3_333_333, Progress: 1, Category: "tv"}
	aliasSource := qbt.Torrent{Hash: fakeHash("ab-alias"), Name: "[KiraSubs] Frieren S2 - 10 (1080p) [ABCD1234].mkv", Size: 1_500_000_000, TotalSize: 1_500_000_000, Progress: 1, Category: "anime"}
	absSource := qbt.Torrent{Hash: fakeHash("ab-epmap"), Name: episodeMapAbsoluteName, Size: episodeMapSize, TotalSize: episodeMapSize, Progress: 1, Category: "anime"}
	folderSource := seasonFolderTorrent(fakeHash("ab-folder"))
	folderFiles := seasonFolderFiles()
	folderSource.Size = sourceFilesTotalSize(folderFiles)
	folderSource.TotalSize = folderSource.Size
	excludedSource := qbt.Torrent{Hash: fakeHash("ab-excluded"), Name: "Excluded.Show.S01E01.1080p.WEB-DL.H.264-KIRI", Size: 4_000_000, TotalSize: 4_000_000, Progress: 1, Category: "blocked"}
	untitledSource := qbt.Torrent{Hash: fakeHash("ab-untitled"), Name: "S01E05.1080p.WEB-DL.H.264-KIRI", Size: 2_200_000, TotalSize: 2_200_000, Progress: 1, Category: "tv"}
	inst2Strict := qbt.Torrent{Hash: fakeHash("ab-inst2-strict"), Name: strictSource.Name, Size: strictSource.Size, TotalSize: strictSource.Size, Progress: 1, Category: "tv"}

	inst1Torrents := make([]qbt.Torrent, 0, 26)
	inst1Torrents = append(inst1Torrents, strictSource, rescueSource, aliasSource, absSource, folderSource, excludedSource, untitledSource)
	for i := range 20 {
		inst1Torrents = append(inst1Torrents, qbt.Torrent{
			Hash: fakeHash(fmt.Sprintf("ab-noise-%d", i)), Name: fmt.Sprintf("Unrelated.Title.%02d.2024.1080p.WEB-DL.H.264-NOISE", i),
			Size: int64(5_000_000 + i*1000), TotalSize: int64(5_000_000 + i*1000), Progress: 1, Category: "movies",
		})
	}
	inst2Torrents := []qbt.Torrent{inst2Strict}

	filesByHash := map[string]qbt.TorrentFiles{
		strictSource.Hash:   {{Name: strictSource.Name + ".mkv", Size: strictSource.Size}},
		rescueSource.Hash:   {{Name: rescueSource.Name + ".mkv", Size: rescueSource.Size}},
		aliasSource.Hash:    {{Name: aliasSource.Name, Size: aliasSource.Size}},
		absSource.Hash:      {{Name: absSource.Name, Size: absSource.Size}},
		folderSource.Hash:   folderFiles,
		excludedSource.Hash: {{Name: excludedSource.Name + ".mkv", Size: excludedSource.Size}},
		inst2Strict.Hash:    {{Name: inst2Strict.Name + ".mkv", Size: inst2Strict.Size}},
		untitledSource.Hash: {{Name: untitledSource.Name + ".mkv", Size: untitledSource.Size}},
	}

	arrStub := &namedArr{results: map[string]*arr.ExternalIDsResult{
		"Sousou no Frieren S02E10 1080p WEB-DL AAC2.0 H.264-KiraSubs": {
			IDs: &models.ExternalIDs{TVDbID: 100}, Titles: frierenAliases,
		},
		untitledSource.Name: {
			IDs: &models.ExternalIDs{TVDbID: 102}, Titles: []string{"Harbor Signal"},
		},
		episodeMapSeasonedName: {
			IDs: &models.ExternalIDs{TVDbID: 101}, EpisodeMap: episodeMapS04E15,
		},
	}}

	makeSvc := func(withHeld bool) *Service {
		syncMgr := newFakeSyncManager(inst1, inst1Torrents, filesByHash)
		syncMgr.cached[inst2.ID] = buildCrossInstanceViews(inst2, inst2Torrents)
		syncMgr.all[inst2.ID] = inst2Torrents
		svc := testService(t, Parts{
			Instances: &fakeInstanceStore{instances: map[int]*models.Instance{1: inst1, 2: inst2}},
			Sync:      syncMgr,
			Arr:       arrStub,
		})
		if withHeld {
			startHeldTitlesOnFake(t, svc)
		}
		return svc
	}

	svcFull := makeSvc(false)
	svcHeld := makeSvc(true)
	instances := []*models.Instance{inst1, inst2}

	summarize := func(matches []boundAnnouncementMatch) []string {
		out := make([]string, len(matches))
		for i, m := range matches {
			out[i] = fmt.Sprintf("%d:%s:%s:%d:%v", m.instanceID, m.torrent.Hash, m.decision.Class, m.decision.Relaxed, m.decision.FixTag)
		}
		slices.SortFunc(out, func(a, b string) int { return cmp.Compare(strings.ToLower(a), strings.ToLower(b)) })
		return out
	}

	cases := []struct {
		name        string
		announce    string
		size        int64
		skipRecheck bool
		rescue      bool
		indiv       bool
		wantCount   int
	}{
		{name: "strict exact multi-instance", announce: strictSource.Name, size: strictSource.Size, wantCount: 2},
		{name: "strict non-exact within tolerance", announce: strictSource.Name, size: strictSource.Size + 500, wantCount: 2},
		{name: "codec exact fallback", announce: "Harbor.Signal.S01E05.1080p.WEB-DL.H.265-KIRI", size: strictSource.Size, wantCount: 2},
		{name: "codec non-exact rejected", announce: "Harbor.Signal.S01E05.1080p.WEB-DL.H.265-KIRI", size: strictSource.Size + 500, wantCount: 0},
		{name: "title rescue enabled", announce: "Different.Voyage.S01E05.1080p.WEB-DL.H.264-VOLT", size: rescueSource.Size, rescue: true, wantCount: 1},
		{name: "title rescue blocked by skipRecheck", announce: "Different.Voyage.S01E05.1080p.WEB-DL.H.264-VOLT", size: rescueSource.Size, rescue: true, skipRecheck: true, wantCount: 0},
		{name: "ARR alternate title exact", announce: "Sousou no Frieren S02E10 1080p WEB-DL AAC2.0 H.264-KiraSubs", size: aliasSource.Size, wantCount: 1},
		{name: "episode map non-exact", announce: episodeMapSeasonedName, size: episodeMapSize + 500, indiv: true, skipRecheck: true, wantCount: 1},
		{name: "season folder waiting then cached", announce: localReadsPack, size: folderSource.Size, wantCount: 1},
		{name: "season folder second pass from index", announce: localReadsPack, size: folderSource.Size, wantCount: 1},
		{name: "untitled name with ARR titles within tolerance", announce: untitledSource.Name, size: untitledSource.Size + 500, wantCount: 1},
		{name: "excluded category filtered", announce: excludedSource.Name, size: excludedSource.Size, wantCount: 0},
		{name: "miss", announce: "Nobody.Home.2026.1080p.WEB-DL.H.264-NOPE", size: 9_876_543, wantCount: 0},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			settings := &models.CrossSeedAutomationSettings{
				WebhookSourceExcludeCategories: []string{"blocked"},
				RescueTitleMismatches:          tc.rescue,
				SkipRecheck:                    tc.skipRecheck,
				FindIndividualEpisodes:         tc.indiv,
			}
			req := &CrossSeedRequest{
				SkipRecheck:            tc.skipRecheck,
				FindIndividualEpisodes: tc.indiv,
			}
			candFull := svcFull.matcher().readName(tc.announce)
			candHeld := svcHeld.matcher().readName(tc.announce)

			gotFull := svcFull.findAutobrrAnnouncementMatches(context.Background(), candFull, tc.size, instances, req, settings)
			gotHeld := svcHeld.findAutobrrAnnouncementMatches(context.Background(), candHeld, tc.size, instances, req, settings)

			require.Equal(t, summarize(gotFull), summarize(gotHeld))
			require.Len(t, gotHeld, tc.wantCount)
		})
	}

	t.Run("target in its first sync falls back to the full scan", func(t *testing.T) {
		syncMgr := newFakeSyncManager(inst1, inst1Torrents, filesByHash)
		syncMgr.cached[inst2.ID] = buildCrossInstanceViews(inst2, inst2Torrents)
		syncMgr.all[inst2.ID] = inst2Torrents
		store := &fakeInstanceStore{instances: map[int]*models.Instance{1: inst1}}
		svc := testService(t, Parts{Instances: store, Sync: syncMgr})
		startHeldTitlesOnFake(t, svc)
		store.instances[inst2.ID] = inst2
		svc.syncManager = webhookApplyFirstSyncTarget{qbittorrentSync: svc.syncManager, id: inst2.ID, owner: webhookApplyUnsyncedOwner()}

		got := svc.findAutobrrAnnouncementMatches(context.Background(), svc.matcher().readName(strictSource.Name), strictSource.Size, instances, &CrossSeedRequest{}, &models.CrossSeedAutomationSettings{})

		require.Equal(t, []string{
			fmt.Sprintf("1:%s:strict:0:false", strictSource.Hash),
			fmt.Sprintf("2:%s:strict:0:false", inst2Strict.Hash),
		}, summarize(got))
	})

	t.Run("unreachable second instance falls back gracefully", func(t *testing.T) {
		svcFullUnreachable := makeSvc(false)
		svcHeldUnreachable := makeSvc(true)
		svcFullUnreachable.syncManager = unreachableInstance{qbittorrentSync: svcFullUnreachable.syncManager, id: 2}
		svcHeldUnreachable.syncManager = unreachableInstance{qbittorrentSync: svcHeldUnreachable.syncManager, id: 2}

		settings := &models.CrossSeedAutomationSettings{}
		req := &CrossSeedRequest{}
		gotFull := svcFullUnreachable.findAutobrrAnnouncementMatches(context.Background(), svcFullUnreachable.matcher().readName(strictSource.Name), strictSource.Size, instances, req, settings)
		gotHeld := svcHeldUnreachable.findAutobrrAnnouncementMatches(context.Background(), svcHeldUnreachable.matcher().readName(strictSource.Name), strictSource.Size, instances, req, settings)

		require.Equal(t, summarize(gotFull), summarize(gotHeld))
		require.Len(t, gotHeld, 1)
		require.Equal(t, 1, gotHeld[0].instanceID)
	})
}

type webhookApplyFirstSyncTarget struct {
	qbittorrentSync

	id    int
	owner *syncowner.Owner
}

func (f webhookApplyFirstSyncTarget) GetSyncOwner(ctx context.Context, instanceID int) (*syncowner.Owner, error) {
	if instanceID == f.id {
		return f.owner, nil
	}
	return f.qbittorrentSync.GetSyncOwner(ctx, instanceID)
}

func webhookApplyUnsyncedOwner() *syncowner.Owner {
	client := qbt.NewClient(qbt.Config{Host: "http://qbt.example.invalid"}).
		WithHTTPClient(&http.Client{Transport: testutil.RoundTripFunc(func(*http.Request) (*http.Response, error) {
			return nil, errHeldUnreachable
		})})
	return syncowner.New(client, qbt.DefaultSyncOptions())
}

func TestAutobrrApplyFindsATorrentInTheSyncThatIsDue(t *testing.T) {
	freshCase(t, false, 1, func(rig *freshRig) {
		instance := rig.instances[0]
		require.NoError(t, instance.owner.Sync(rig.t.Context()))
		pass(500 * time.Millisecond)
		instance.hold(freshName, 1)
		instance.owner.SyncAfterAdd()
		pass(time.Second)
		targets := []*models.Instance{{ID: 1, Name: "instance1", IsActive: true}}

		matches := rig.svc.findAutobrrAnnouncementMatches(rig.t.Context(), rig.svc.matcher().readName(freshName), heldSingleSize, targets, &CrossSeedRequest{}, &models.CrossSeedAutomationSettings{})

		require.Len(t, matches, 1)
		require.Equal(t, freshName, matches[0].torrent.Name)
	})
}
