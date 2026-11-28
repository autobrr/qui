// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/autobrr/go-cache/ttlcache"
	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func TestProcessAutomationCandidatePropagatesEpisodeFlag(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	packTorrent := stubTorrent(fakeHash("packhash"), "Show.S01.1080p.BluRay-GROUP", qbt.TorrentFiles{{Name: "Show.S01E01.1080p.BluRay-GROUP.mkv", Size: 1024}})
	packTorrent.Category = "tv"
	rig := newFilesCacheRig(t, packTorrent)
	instanceID := rig.instanceID

	torznab := newTorznabServer(t, 10)
	service := testService(t, Parts{
		Instances: &episodeInstanceStore{
			instances: map[int]*models.Instance{
				instanceID: {
					ID:   instanceID,
					Name: "Test",
				},
			},
		},
		Sync:    rig.sm,
		Torznab: torznab.jackett,
	})

	var captured *CrossSeedRequest
	service.injection = newInjectionStandIn(func(ctx context.Context, req *CrossSeedRequest) (*CrossSeedResponse, error) {
		captured = req
		return &CrossSeedResponse{
			Success: true,
			Results: []InstanceCrossSeedResult{
				{
					InstanceID:   instanceID,
					InstanceName: "Test",
					Success:      true,
					Status:       "added",
				},
			},
		}, nil
	})

	settings := &models.CrossSeedAutomationSettings{
		RSSAutomationTags:      []string{"cross-seed"},
		TargetInstanceIDs:      []int{instanceID},
		FindIndividualEpisodes: true,
	}

	run := &models.CrossSeedRun{}
	result := jackett.SearchResult{
		Indexer:              "Example",
		IndexerID:            10,
		Title:                "Show.S01.1080p.BluRay-GROUP",
		DownloadURL:          torznab.url("download.torrent"),
		GUID:                 "guid-1",
		Size:                 1024,
		PublishDate:          time.Now(),
		DownloadVolumeFactor: 1.0,
		UploadVolumeFactor:   1.0,
	}

	status, _, err := service.processAutomationCandidate(ctx, run, settings, nil, result, AutomationRunOptions{}, map[int]jackett.EnabledIndexerInfo{})
	require.NoError(t, err)
	require.Equal(t, models.CrossSeedFeedItemStatusProcessed, status)
	require.NotNil(t, captured)
	require.True(t, captured.FindIndividualEpisodes, "automation requests must propagate episode flag")
}

func TestApplyTorrentSearchResultsPropagatesEpisodeFlag(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	sourceV2 := strings.Repeat("ab", 32)
	sourceTorrent := qbtstub.Torrent{
		Hash:       sourceV2[:40],
		InfohashV2: sourceV2,
		Name:       "Show.S01.1080p.BluRay-GROUP",
	}
	rig := newFilesCacheRig(t, sourceTorrent)
	instanceID := rig.instanceID

	torznab := newTorznabServer(t, 99)
	service := testService(t, Parts{
		Sync:    rig.sm,
		Torznab: torznab.jackett,
	})
	service.searchResultCache = ttlcache.New[string, cachedTorrentSearchResults]()
	service.automationSettingsLoader = func(context.Context) (*models.CrossSeedAutomationSettings, error) {
		settings := models.DefaultCrossSeedAutomationSettings()
		return settings, nil
	}

	cached := TorrentSearchResult{
		Indexer:     "Indexer",
		IndexerID:   99,
		Title:       "Show.S01E01.1080p.BluRay-GROUP",
		DownloadURL: torznab.url("episode.torrent"),
		GUID:        "guid-2",
		Size:        2048,
		SearchDecision: searchDecisionProvenance{
			Class:        searchCandidateClassExactSizeFallback,
			Relaxed:      differencesOf(differenceCollection),
			SourceTitles: []string{"ARR Alias"},
		},
	}
	service.cacheSearchResults(instanceID, sourceTorrent.Hash, []TorrentSearchResult{cached})

	var captured *CrossSeedRequest
	service.injection = newInjectionStandIn(func(ctx context.Context, req *CrossSeedRequest) (*CrossSeedResponse, error) {
		captured = req
		return &CrossSeedResponse{
			Success: true,
			Results: []InstanceCrossSeedResult{
				{
					InstanceID:   instanceID,
					InstanceName: "Manual",
					Success:      true,
					Status:       "added",
				},
			},
		}, nil
	})

	startPaused := true
	req := &ApplyTorrentSearchRequest{
		Selections: []TorrentSearchSelection{
			{
				IndexerID:   cached.IndexerID,
				DownloadURL: cached.DownloadURL,
				GUID:        cached.GUID,
			},
		},
		UseTag:                 false,
		StartPaused:            &startPaused,
		FindIndividualEpisodes: true,
	}

	_, err := service.ApplyTorrentSearchResults(ctx, instanceID, mustParseHash(t, strings.ToUpper(sourceV2)), req)
	require.NoError(t, err)
	require.NotNil(t, captured)
	require.True(t, captured.FindIndividualEpisodes, "apply requests must propagate episode flag")
	require.Equal(t, searchCandidateClassExactSizeFallback, captured.SearchDecision.Class)
	require.Equal(t, instanceID, captured.SearchDecision.SourceInstanceID)
	require.Equal(t, mustParseHash(t, sourceTorrent.Hash), captured.SearchDecision.SourceHash)
	require.Equal(t, cached.SearchDecision.Relaxed, captured.SearchDecision.Relaxed)
	require.Equal(t, cached.SearchDecision.SourceTitles, captured.SearchDecision.SourceTitles)
}

func TestCacheSearchResultsEmptyResultsOverwritePrevious(t *testing.T) {
	t.Parallel()

	service := testService(t, Parts{})
	service.searchResultCache = ttlcache.New[string, cachedTorrentSearchResults]()

	const (
		instanceID = 3
		hash       = "abc123"
	)

	service.cacheSearchResults(instanceID, hash, []TorrentSearchResult{
		{
			IndexerID:   99,
			Title:       "Previous.Result",
			DownloadURL: "https://example.invalid/previous.torrent",
		},
	})
	service.cacheSearchResults(instanceID, hash, nil)

	cached := service.getCachedSearchResults(instanceID, hash)
	require.NotNil(t, cached)
	require.Empty(t, cached.results)
}

type episodeInstanceStore struct {
	instances map[int]*models.Instance
}

func (f *episodeInstanceStore) Get(_ context.Context, id int) (*models.Instance, error) {
	inst, ok := f.instances[id]
	if !ok {
		return nil, fmt.Errorf("instance %d not found", id)
	}
	return inst, nil
}

func (f *episodeInstanceStore) List(_ context.Context) ([]*models.Instance, error) {
	list := make([]*models.Instance, 0, len(f.instances))
	for _, inst := range f.instances {
		list = append(list, inst)
	}
	return list, nil
}
