// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/jackett"
)

func TestMaybeDivertSeasonPack_RecordsCooldownWithoutResultInstanceIDAndTracksSourceTitle(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	service, _, instanceID := newEnsembleSearchState(t, nil, true)
	service.instanceStore = &episodeInstanceStore{
		instances: map[int]*models.Instance{
			instanceID: {ID: instanceID, Name: "Fallback"},
		},
	}

	settings := models.DefaultCrossSeedAutomationSettings()
	settings.SeasonPackAutomationEnabled = true
	service.settingsSource = fixedSettings{settings: settings}
	service.seasonPackAdd = newSeasonPackAddStandIn(func(context.Context, seasonPackRequest) (*seasonPackApplyResult, error) {
		return &seasonPackApplyResult{applied: false, reason: "drifted"}, nil
	})

	metaName := "Show.Title.Season.01.1080p"
	rssTitle := "Show.Title.S01.1080p.WEB.H264-GRP"
	req := &CrossSeedRequest{
		sourceTitle:               rssTitle,
		respectSeasonPackCooldown: true,
	}

	service.maybeDivertSeasonPack(ctx, req, metaName, &CrossSeedResponse{})

	_, foundMeta, err := service.automationStore.GetLatestSearchHistory(ctx, seasonPackFailKey(metaName))
	require.NoError(t, err)
	require.True(t, foundMeta, "cooldown stamp missing for torrent meta.Name")

	_, foundSource, err := service.automationStore.GetLatestSearchHistory(ctx, seasonPackFailKey(rssTitle))
	require.NoError(t, err)
	require.True(t, foundSource, "cooldown stamp missing for differing RSS sourceTitle")
}

func TestMaybeDivertSeasonPack_RespectsActiveCooldownWhenRequested(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name         string
		stamped      bool
		respect      bool
		wantRequests int
	}{
		{name: "an RSS request waits out the cooldown", stamped: true, respect: true, wantRequests: 0},
		{name: "an RSS request with no cooldown applies", stamped: false, respect: true, wantRequests: 1},
		{name: "a request that does not wait applies during the cooldown", stamped: true, respect: false, wantRequests: 1},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			ctx := context.Background()
			service, _, instanceID := newEnsembleSearchState(t, nil, true)
			settings := models.DefaultCrossSeedAutomationSettings()
			settings.SeasonPackAutomationEnabled = true
			service.settingsSource = fixedSettings{settings: settings}

			rssTitle := "Show.Title.S01.1080p.WEB.H264-GRP"
			if tt.stamped {
				require.NoError(t, service.automationStore.UpsertSearchHistory(
					ctx, instanceID, seasonPackFailKey(rssTitle), time.Now().UTC().Add(-10*time.Minute)))
			}

			seasonPackAdd := newSeasonPackAddStandIn(func(context.Context, seasonPackRequest) (*seasonPackApplyResult, error) {
				return &seasonPackApplyResult{applied: false, reason: "drifted"}, nil
			})
			service.seasonPackAdd = seasonPackAdd

			req := &CrossSeedRequest{
				TargetInstanceIDs:         []int{instanceID},
				sourceTitle:               rssTitle,
				respectSeasonPackCooldown: tt.respect,
			}
			service.maybeDivertSeasonPack(ctx, req, "Other.Internal.Pack.Name", &CrossSeedResponse{})
			require.Len(t, seasonPackAdd.Requests(), tt.wantRequests)
		})
	}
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
				{InstanceName: "Test", Success: false, Status: "no_match"},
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

			ctx := context.Background()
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
				Instances: &episodeInstanceStore{
					instances: map[int]*models.Instance{
						instanceID: {ID: instanceID, Name: "Test"},
					},
				},
				Sync:           rig.sm,
				CrossSeedStore: store,
				Torznab:        torznab.jackett,
			})
			service.injection = newInjectionStandIn(func(_ context.Context, req *CrossSeedRequest) (*CrossSeedResponse, error) {
				require.True(t, req.respectSeasonPackCooldown)
				require.Equal(t, packTitle, req.sourceTitle)
				results := make([]InstanceCrossSeedResult, len(tt.results))
				for i, r := range tt.results {
					r.InstanceID = instanceID
					results[i] = r
				}
				return &CrossSeedResponse{
					seasonPackTried:         true,
					seasonPackPermanentFail: true,
					Results:                 results,
				}, nil
			})

			settings := &models.CrossSeedAutomationSettings{
				TargetInstanceIDs:           []int{instanceID},
				FindIndividualEpisodes:      true,
				SeasonPackAutomationEnabled: true,
			}
			run := &models.CrossSeedRun{}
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
