// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"fmt"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/jackett"
)

func TestRSSAutomationSnapshotIndexMatchesFullScan(t *testing.T) {
	t.Parallel()

	inst1 := &models.Instance{ID: 1, Name: "primary", IsActive: true}
	inst2 := &models.Instance{ID: 2, Name: "secondary", IsActive: true}

	exactEp := qbt.Torrent{Hash: fakeHash("rss-ep"), Name: "Azure.Compass.S01E05.1080p.WEB-DL.H.264-KIRI", Size: 1_100_000, TotalSize: 1_100_000, Progress: 1, Category: "tv"}
	packEp1 := qbt.Torrent{Hash: fakeHash("rss-pack-e1"), Name: "Amber.Quay.S02E01.1080p.WEB-DL.H.264-KIRI", Size: 1_200_000, TotalSize: 1_200_000, Progress: 1, Category: "tv"}
	packEp2 := qbt.Torrent{Hash: fakeHash("rss-pack-e2"), Name: "Amber.Quay.S02E02.1080p.WEB-DL.H.264-KIRI", Size: 1_250_000, TotalSize: 1_250_000, Progress: 1, Category: "tv"}
	seasonPack := qbt.Torrent{Hash: fakeHash("rss-pack"), Name: "Copper.Fjord.S01.1080p.WEB-DL.H.264-KIRI", Size: 12_000_000, TotalSize: 12_000_000, Progress: 1, Category: "tv"}
	akaTorrent := qbt.Torrent{Hash: fakeHash("rss-aka"), Name: "Quiet Harbor AKA Stiller Hafen 2023 1080p BluRay x264-KIRI", Size: 3_400_000, TotalSize: 3_400_000, Progress: 1, Category: "movies"}
	numeralPack := qbt.Torrent{Hash: fakeHash("rss-numeral"), Name: "Kaiju.Squad.100.III.1080p.WEB.H.264-KIRI", Size: 8_000_000, TotalSize: 8_000_000, Progress: 1, Category: "tv"}
	emptyTitle := qbt.Torrent{Hash: fakeHash("rss-empty"), Name: "1080p.WEB-DL.H.264-KIRI", Size: 900_000, TotalSize: 900_000, Progress: 1, Category: "tv"}
	rescueSource := qbt.Torrent{Hash: fakeHash("rss-rescue"), Name: "Quiet.Meadow.S01E05.1080p.WEB-DL.H.264-VOLT", Size: 5_555_555, TotalSize: 5_555_555, Progress: 1, Category: "tv"}
	inst2Copy := qbt.Torrent{Hash: fakeHash("rss-inst2-ep"), Name: exactEp.Name, Size: exactEp.Size, TotalSize: exactEp.TotalSize, Progress: 1, Category: "tv"}

	inst1Torrents := make([]qbt.Torrent, 0, 33)
	inst1Torrents = append(inst1Torrents, exactEp, packEp1, packEp2, seasonPack, akaTorrent, numeralPack, emptyTitle, rescueSource)
	for i := range 25 {
		inst1Torrents = append(inst1Torrents, qbt.Torrent{
			Hash: fakeHash(fmt.Sprintf("rss-noise-%d", i)), Name: fmt.Sprintf("Other.Show.%02d.S01E01.1080p.WEB-DL.H.264-NOISE", i),
			Size: int64(2_000_000 + i*1000), TotalSize: int64(2_000_000 + i*1000), Progress: 1, Category: "tv",
		})
	}
	inst2Torrents := []qbt.Torrent{inst2Copy}

	filesByHash := map[string]qbt.TorrentFiles{
		exactEp.Hash:      {{Name: exactEp.Name + ".mkv", Size: exactEp.Size}},
		packEp1.Hash:      {{Name: packEp1.Name + ".mkv", Size: packEp1.Size}},
		packEp2.Hash:      {{Name: packEp2.Name + ".mkv", Size: packEp2.Size}},
		seasonPack.Hash:   {{Name: seasonPack.Name + "/Copper.Fjord.S01E01.1080p.WEB-DL.H.264-KIRI.mkv", Size: 6_000_000}, {Name: seasonPack.Name + "/Copper.Fjord.S01E02.1080p.WEB-DL.H.264-KIRI.mkv", Size: 6_000_000}},
		akaTorrent.Hash:   {{Name: "Stiller.Hafen.2023.1080p.BluRay.x264-KIRI.mkv", Size: akaTorrent.Size}},
		numeralPack.Hash:  {{Name: numeralPack.Name + "/Kaiju.Squad.100.S03E01.1080p.WEB.H.264-KIRI.mkv", Size: 4_000_000}, {Name: numeralPack.Name + "/Kaiju.Squad.100.S03E02.1080p.WEB.H.264-KIRI.mkv", Size: 4_000_000}},
		emptyTitle.Hash:   {{Name: emptyTitle.Name + ".mkv", Size: emptyTitle.Size}},
		rescueSource.Hash: {{Name: rescueSource.Name + ".mkv", Size: rescueSource.Size}},
		inst2Copy.Hash:    {{Name: inst2Copy.Name + ".mkv", Size: inst2Copy.Size}},
	}

	syncMgr := newFakeSyncManager(inst1, inst1Torrents, filesByHash)
	syncMgr.cached[inst2.ID] = buildCrossInstanceViews(inst2, inst2Torrents)
	syncMgr.all[inst2.ID] = inst2Torrents
	settings := &models.CrossSeedAutomationSettings{
		TargetInstanceIDs:     []int{1, 2},
		RescueTitleMismatches: true,
	}
	svc := testService(t, Parts{
		Instances: &fakeInstanceStore{instances: map[int]*models.Instance{1: inst1, 2: inst2}},
		Sync:      syncMgr,
		Settings:  fixedSettings{settings: settings},
	})

	indexedSnapshots := svc.buildAutomationSnapshots(t.Context(), settings.TargetInstanceIDs, settings)
	require.NotNil(t, indexedSnapshots)
	require.NotNil(t, indexedSnapshots.index[1])
	require.NotNil(t, indexedSnapshots.index[2])

	unindexedSnapshots := &automationSnapshots{
		instances: indexedSnapshots.instances,
		torrents:  indexedSnapshots.torrents,
	}

	candidateCases := []struct {
		name           string
		req            FindCandidatesRequest
		wantCandidates int
		wantUsable     int
	}{
		{
			name:           "strict multi-instance episode",
			req:            FindCandidatesRequest{TorrentName: exactEp.Name, TargetInstanceIDs: []int{1, 2}},
			wantCandidates: 2,
		},
		{
			name:           "season pack counts usable held episodes",
			req:            FindCandidatesRequest{TorrentName: "Amber.Quay.S02.1080p.WEB-DL.H.264-KIRI", TargetInstanceIDs: []int{1, 2}},
			wantCandidates: 0,
			wantUsable:     2,
		},
		{
			name:           "individual episode from season pack",
			req:            FindCandidatesRequest{TorrentName: "Copper.Fjord.S01E01.1080p.WEB-DL.H.264-KIRI", TargetInstanceIDs: []int{1, 2}, FindIndividualEpisodes: true},
			wantCandidates: 1,
		},
		{
			name:           "AKA alternate title match",
			req:            FindCandidatesRequest{TorrentName: "Stiller.Hafen.2023.1080p.BluRay.x264-KIRI", TargetInstanceIDs: []int{1, 2}},
			wantCandidates: 1,
		},
		{
			name:           "roman numeral season pack against S03 episode",
			req:            FindCandidatesRequest{TorrentName: "Kaiju.Squad.100.S03E01.1080p.WEB.H.264-KIRI", TargetInstanceIDs: []int{1, 2}, FindIndividualEpisodes: true},
			wantCandidates: 1,
		},
		{
			name:           "empty title pointer equality",
			req:            FindCandidatesRequest{TorrentName: emptyTitle.Name, TargetInstanceIDs: []int{1, 2}},
			wantCandidates: 1,
		},
		{
			name: "admitted search source title rescue",
			req: FindCandidatesRequest{
				TorrentName:       "Different.Title.S01E05.1080p.WEB-DL.H.264-VOLT",
				TargetInstanceIDs: []int{1, 2},
				SearchDecision: searchDecisionProvenance{
					Class:               searchCandidateClassTitleRescue,
					SearchCandidateName: "Different.Title.S01E05.1080p.WEB-DL.H.264-VOLT",
					SourceInstanceID:    1,
					SourceHash:          mustParseHash(t, rescueSource.Hash),
				},
			},
			wantCandidates: 1,
		},
		{
			name:           "unmatched item",
			req:            FindCandidatesRequest{TorrentName: "Nobody.Home.S09E09.1080p.WEB-DL.H.264-NOPE", TargetInstanceIDs: []int{1, 2}},
			wantCandidates: 0,
		},
	}

	for _, tc := range candidateCases {
		t.Run("candidates/"+tc.name, func(t *testing.T) {
			reqCopy1, reqCopy2, reqCopy3 := tc.req, tc.req, tc.req
			gotIndexed, err := svc.candidates.find(t.Context(), &reqCopy1, indexedSnapshots)
			require.NoError(t, err)
			gotUnindexed, err := svc.candidates.find(t.Context(), &reqCopy2, unindexedSnapshots)
			require.NoError(t, err)
			gotNil, err := svc.candidates.find(t.Context(), &reqCopy3, nil)
			require.NoError(t, err)

			require.Equal(t, gotUnindexed.Candidates, gotIndexed.Candidates)
			require.Equal(t, gotNil.Candidates, gotIndexed.Candidates)
			require.Equal(t, gotUnindexed.seasonPackUsableEpisodes, gotIndexed.seasonPackUsableEpisodes)
			require.Equal(t, gotNil.seasonPackUsableEpisodes, gotIndexed.seasonPackUsableEpisodes)
			require.Len(t, gotIndexed.Candidates, tc.wantCandidates)
			require.Equal(t, tc.wantUsable, gotIndexed.seasonPackUsableEpisodes)
		})
	}

	announcementCases := []struct {
		name      string
		result    jackett.SearchResult
		wantCount int
	}{
		{
			name:      "exact size codec fallback",
			result:    jackett.SearchResult{Title: "Azure.Compass.S01E05.1080p.WEB-DL.H.265-KIRI", Size: exactEp.Size},
			wantCount: 2,
		},
		{
			name:      "exact size title rescue",
			result:    jackett.SearchResult{Title: "Different.Voyage.S01E05.1080p.WEB-DL.H.264-VOLT", Size: rescueSource.Size},
			wantCount: 1,
		},
		{
			name:      "non-exact size miss",
			result:    jackett.SearchResult{Title: "Azure.Compass.S01E05.1080p.WEB-DL.H.265-KIRI", Size: exactEp.Size - 1},
			wantCount: 0,
		},
	}

	indexedCtx := &automationContext{snapshots: indexedSnapshots}
	unindexedCtx := &automationContext{snapshots: unindexedSnapshots}
	for _, tc := range announcementCases {
		t.Run("announcement/"+tc.name, func(t *testing.T) {
			gotIndexed, err := svc.findRSSAnnouncementMatches(t.Context(), tc.result, settings, indexedCtx)
			require.NoError(t, err)
			gotUnindexed, err := svc.findRSSAnnouncementMatches(t.Context(), tc.result, settings, unindexedCtx)
			require.NoError(t, err)

			require.Equal(t, gotUnindexed, gotIndexed)
			require.Len(t, gotIndexed, tc.wantCount)
		})
	}
}

func TestRSSIndexFindsEmptyTitleAfterParserCacheExpiry(t *testing.T) {
	t.Parallel()

	instance := &models.Instance{ID: 1, Name: "primary", IsActive: true}
	held := qbt.Torrent{Hash: fakeHash("rss-index-empty"), Name: "S01E01.1080p.WEB-DL.H.264-KIRI", Size: 900_000, TotalSize: 900_000, Progress: 1, Category: "tv"}
	settings := &models.CrossSeedAutomationSettings{TargetInstanceIDs: []int{instance.ID}}
	svc := testService(t, Parts{
		Instances: &fakeInstanceStore{instances: map[int]*models.Instance{instance.ID: instance}},
		Sync:      newFakeSyncManager(instance, []qbt.Torrent{held}, map[string]qbt.TorrentFiles{held.Hash: {{Name: held.Name + ".mkv", Size: held.Size}}}),
		Settings:  fixedSettings{settings: settings},
	})
	snapshots := svc.buildAutomationSnapshots(t.Context(), settings.TargetInstanceIDs, settings)
	require.NotNil(t, snapshots.instanceIndex(instance.ID))

	// A new parser stands in for the expiry of the parse that the snapshot took, as in an RSS run longer than its TTL.
	svc.releaseCache = NewReleaseCache()

	got, err := svc.candidates.find(t.Context(), &FindCandidatesRequest{TorrentName: held.Name, TargetInstanceIDs: []int{instance.ID}}, snapshots)
	require.NoError(t, err)
	require.Len(t, got.Candidates, 1)
}
