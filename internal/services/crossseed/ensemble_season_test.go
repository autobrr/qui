// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/pkg/stringutils"
)

func TestEnsembleSeasonPseudoHash(t *testing.T) {
	t.Parallel()

	roundTrips := []ensembleGroupKey{
		{normalizedTitle: "show title", season: 1},
		{normalizedTitle: "show title", season: 0},
		{normalizedTitle: "title: subtitle", season: 12},
		{normalizedTitle: "show", season: 100},
	}
	for _, key := range roundTrips {
		parsed, ok := parseEnsembleSeasonPseudoHash(ensembleSeasonPseudoHash(key))
		require.True(t, ok, "round trip failed for %+v", key)
		require.Equal(t, key, parsed)
	}

	rejected := []string{
		"",
		"abcdef1234567890",
		"season:",
		"season::s01",
		"season:show title",
		"season:show title:sxx",
		"season:show title:s-1",
		"pack:show title:s01",
	}
	for _, hash := range rejected {
		_, ok := parseEnsembleSeasonPseudoHash(hash)
		require.False(t, ok, "expected parse rejection for %q", hash)
	}

	require.True(t, isEnsembleSeasonCandidate("season:show:s01"))
	require.False(t, isEnsembleSeasonCandidate("abcdef1234567890"))
}

func TestBuildEnsembleSeasonCandidates(t *testing.T) {
	t.Parallel()

	service := testService(t, Parts{})
	norm := service.stringNormalizer.Normalize

	episode := func(name string) qbt.Torrent {
		return qbt.Torrent{Hash: name, Name: name, Progress: 1.0}
	}

	tests := []struct {
		name       string
		torrents   []qbt.Torrent
		packSource []qbt.Torrent
		wantHashes []string
		wantNames  []string
	}{
		{
			name: "three distinct episodes form a group",
			torrents: []qbt.Torrent{
				episode("Show.Title.S01E01.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01E02.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01E03.1080p.WEB.H264-GRP"),
			},
			wantHashes: []string{"season:" + norm("Show Title") + ":s01"},
			wantNames:  []string{"Show Title S01"},
		},
		{
			name: "duplicate episode numbers do not reach the floor",
			torrents: []qbt.Torrent{
				episode("Show.Title.S01E01.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01E01.1080p.WEB.H264-OTHER"),
				episode("Show.Title.S01E02.1080p.WEB.H264-GRP"),
			},
		},
		{
			name: "two distinct episodes stay below the floor",
			torrents: []qbt.Torrent{
				episode("Show.Title.S01E01.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01E02.1080p.WEB.H264-GRP"),
			},
		},
		{
			name: "incomplete episodes are excluded",
			torrents: []qbt.Torrent{
				episode("Show.Title.S01E01.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01E02.1080p.WEB.H264-GRP"),
				{Hash: "partial", Name: "Show.Title.S01E03.1080p.WEB.H264-GRP", Progress: 0.5},
			},
		},
		{
			name: "moving episode does not count toward the group",
			torrents: []qbt.Torrent{
				episode("Show.Title.S01E01.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01E02.1080p.WEB.H264-GRP"),
				{Hash: "moving", Name: "Show.Title.S01E03.1080p.WEB.H264-GRP", Progress: 1, State: qbt.TorrentStateMoving},
			},
		},
		{
			name: "a seeded two-parter does not suppress and counts each episode it names",
			torrents: []qbt.Torrent{
				episode("Show.Title.S01E01E02.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01E03.1080p.WEB.H264-GRP"),
			},
			wantHashes: []string{"season:" + norm("Show Title") + ":s01"},
			wantNames:  []string{"Show Title S01"},
		},
		{
			name: "seeded pack suppresses its season only",
			torrents: []qbt.Torrent{
				episode("Show.Title.S01E01.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01E02.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01E03.1080p.WEB.H264-GRP"),
				episode("Show.Title.S02E01.1080p.WEB.H264-GRP"),
				episode("Show.Title.S02E02.1080p.WEB.H264-GRP"),
				episode("Show.Title.S02E03.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01.1080p.WEB.H264-GRP"),
			},
			wantHashes: []string{"season:" + norm("Show Title") + ":s02"},
			wantNames:  []string{"Show Title S02"},
		},
		{
			name: "seeded pack outside the run scope suppresses its group",
			torrents: []qbt.Torrent{
				episode("Show.Title.S01E01.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01E02.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01E03.1080p.WEB.H264-GRP"),
			},
			packSource: []qbt.Torrent{
				episode("Show.Title.S01E01.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01E02.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01E03.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01.1080p.WEB.H264-GRP"),
			},
		},
		{
			name: "downloading pack still suppresses its group",
			torrents: []qbt.Torrent{
				episode("Show.Title.S01E01.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01E02.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01E03.1080p.WEB.H264-GRP"),
			},
			packSource: []qbt.Torrent{
				episode("Show.Title.S01E01.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01E02.1080p.WEB.H264-GRP"),
				episode("Show.Title.S01E03.1080p.WEB.H264-GRP"),
				{Hash: "pack", Name: "Show.Title.S01.1080p.WEB.H264-GRP", Progress: 0.3},
			},
		},
		{
			name: "absolute numbered episodes group without a season",
			torrents: []qbt.Torrent{
				episode("[SubsPlease] Overtake! - 01 (1080p) [F5A70A05]"),
				episode("[SubsPlease] Overtake! - 02 (1080p) [A1B2C3D4]"),
				episode("[SubsPlease] Overtake! - 03 (1080p) [B2C3D4E5]"),
			},
			wantHashes: []string{"season:" + norm("Overtake!") + ":s00"},
			wantNames:  []string{"Overtake!"},
		},
		{
			name: "groups sort deterministically by hash",
			torrents: []qbt.Torrent{
				episode("Zeta.Show.S01E01.1080p.WEB.H264-GRP"),
				episode("Zeta.Show.S01E02.1080p.WEB.H264-GRP"),
				episode("Zeta.Show.S01E03.1080p.WEB.H264-GRP"),
				episode("Alpha.Show.S02E01.1080p.WEB.H264-GRP"),
				episode("Alpha.Show.S02E02.1080p.WEB.H264-GRP"),
				episode("Alpha.Show.S02E03.1080p.WEB.H264-GRP"),
			},
			wantHashes: []string{
				"season:" + norm("Alpha Show") + ":s02",
				"season:" + norm("Zeta Show") + ":s01",
			},
			wantNames: []string{"Alpha Show S02", "Zeta Show S01"},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			packSource := tt.packSource
			if packSource == nil {
				packSource = tt.torrents
			}
			virtual := service.buildEnsembleSeasonCandidates(t.Context(), 1, testTorrentRefs(tt.torrents), testTorrentRefs(packSource), nil)
			var gotHashes, gotNames []string
			for _, v := range virtual {
				require.InDelta(t, 1.0, v.Progress, 0, "virtual entries must pass the completeness skip")
				gotHashes = append(gotHashes, v.Hash)
				gotNames = append(gotNames, v.Name)
			}
			require.Equal(t, tt.wantHashes, gotHashes)
			require.Equal(t, tt.wantNames, gotNames)
		})
	}
}

func newEnsembleSearchState(t *testing.T, torrents []qbtstub.Torrent, ensemble bool) (*Service, *searchRunState, int) {
	t.Helper()
	ctx := context.Background()
	rig := newFilesCacheRig(t, torrents...)
	db := rig.db

	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i)
	}
	store, err := models.NewCrossSeedStore(db, key)
	require.NoError(t, err)
	service := testService(t, Parts{
		CrossSeedStore: store,
		Settings:       store,
		Sync:           rig.sm,
	})

	run, err := store.CreateSearchRun(ctx, &models.CrossSeedSearchRun{
		InstanceID:      rig.instanceID,
		Status:          models.CrossSeedSearchRunStatusRunning,
		StartedAt:       time.Now().UTC(),
		Filters:         models.CrossSeedSearchFilters{},
		IndexerIDs:      []int{},
		IntervalSeconds: 60,
		CooldownMinutes: 720,
	})
	require.NoError(t, err)

	state := &searchRunState{
		history: &collectedResults{},
		run:     run,
		opts: SearchRunOptions{
			InstanceID:           rig.instanceID,
			CooldownMinutes:      720,
			EnsembleSeasonSearch: ensemble,
		},
		resolvedTorznabIndexerIDs: []int{10},
	}
	return service, state, rig.instanceID
}

func TestRefreshSearchQueue_EnsembleInjection(t *testing.T) {
	t.Parallel()

	episodes := []qbtstub.Torrent{
		{Hash: fakeHash("ep1"), Name: "Show.Title.S01E01.1080p.WEB.H264-GRP"},
		{Hash: fakeHash("ep2"), Name: "Show.Title.S01E02.1080p.WEB.H264-GRP"},
		{Hash: fakeHash("ep3"), Name: "Show.Title.S01E03.1080p.WEB.H264-GRP"},
	}
	pseudoHash := "season:" + stringutils.NewDefaultNormalizer().Normalize("Show Title") + ":s01"

	t.Run("toggle on appends virtual entry after real torrents", func(t *testing.T) {
		t.Parallel()
		ctx := context.Background()
		service, state, _ := newEnsembleSearchState(t, episodes, true)

		require.NoError(t, service.refreshSearchQueue(ctx, state))

		require.Len(t, state.source.queue, 4)
		require.Equal(t, pseudoHash, state.source.queue[3].Hash, "virtual entry must queue last")
		require.Equal(t, 4, state.run.TotalTorrents)
	})

	t.Run("toggle off injects nothing", func(t *testing.T) {
		t.Parallel()
		ctx := context.Background()
		service, state, _ := newEnsembleSearchState(t, episodes, false)

		require.NoError(t, service.refreshSearchQueue(ctx, state))

		require.Len(t, state.source.queue, 3)
	})

	t.Run("existing search history cools down the virtual entry", func(t *testing.T) {
		t.Parallel()
		ctx := context.Background()
		service, state, instanceID := newEnsembleSearchState(t, episodes, true)

		store := service.automationStore
		require.NoError(t, store.UpsertSearchHistory(ctx, instanceID, pseudoHash, time.Now().UTC().Add(-1*time.Hour)))

		require.NoError(t, service.refreshSearchQueue(ctx, state))

		require.Len(t, state.source.queue, 4)
		require.Equal(t, 3, state.run.TotalTorrents, "cooled-down virtual entry must not count as eligible")
		require.True(t, state.source.skipCache[stringutils.DefaultNormalizer.Normalize(pseudoHash)])
	})
}

func TestRefreshSearchQueue_SkipIndividualEpisodes(t *testing.T) {
	t.Parallel()

	mixed := []qbtstub.Torrent{
		{Hash: fakeHash("ep1"), Name: "Show.Title.S01E01.1080p.WEB.H264-GRP"},
		{Hash: fakeHash("ep2"), Name: "Show.Title.S01E02.1080p.WEB.H264-GRP"},
		{Hash: fakeHash("ep3"), Name: "Show.Title.S01E03.1080p.WEB.H264-GRP"},
		{Hash: fakeHash("anime1"), Name: "[Grp] Anime Show - 042 (1080p) [ABCD1234]"},
		{Hash: fakeHash("movie1"), Name: "Some.Movie.2020.1080p.BluRay.x264-GRP"},
	}
	pseudoHash := "season:" + stringutils.NewDefaultNormalizer().Normalize("Show Title") + ":s01"

	queueHashes := func(state *searchRunState) []string {
		hashes := make([]string, 0, len(state.source.queue))
		for i := range state.source.queue {
			hashes = append(hashes, state.source.queue[i].Hash)
		}
		return hashes
	}

	t.Run("flag on excludes episodes but still forms ensemble groups", func(t *testing.T) {
		t.Parallel()
		ctx := context.Background()
		service, state, _ := newEnsembleSearchState(t, mixed, true)
		state.opts.SkipIndividualEpisodes = true

		require.NoError(t, service.refreshSearchQueue(ctx, state))

		require.Equal(t, []string{fakeHash("movie1"), pseudoHash}, queueHashes(state))
	})

	t.Run("flag on without ensemble leaves only non-episode torrents", func(t *testing.T) {
		t.Parallel()
		ctx := context.Background()
		service, state, _ := newEnsembleSearchState(t, mixed, false)
		state.opts.SkipIndividualEpisodes = true

		require.NoError(t, service.refreshSearchQueue(ctx, state))

		require.Equal(t, []string{fakeHash("movie1")}, queueHashes(state))
	})
}

func TestProcessEnsembleSeasonCandidate_NoIndexers(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	service, state, _ := newEnsembleSearchState(t, nil, true)
	state.resolvedTorznabIndexerIDs = []int{}

	torrent := &qbt.Torrent{Hash: "season:show title:s01", Name: "Show Title S01", Progress: 1.0}
	delay, err := service.processEnsembleSeasonCandidate(ctx, state, searchCandidate{&searchSource{instanceID: state.opts.InstanceID}, torrent}, time.Now().UTC())
	require.NoError(t, err)
	require.False(t, delay)
	require.Equal(t, 1, state.run.TorrentsSkipped)
	results := searchResultsOf(state)
	require.NotEmpty(t, results)
	require.Equal(t, runresult.NoSite, results[len(results)-1].Reason)
	require.Equal(t, "season pack searches require a Torznab indexer", results[len(results)-1].Detail)
}

func TestProcessEnsembleSeasonCandidate_FailedSearchIsNotTorznabSearch(t *testing.T) {
	t.Parallel()
	service, state, _ := newEnsembleSearchState(t, nil, true)
	service.jackettService = jackett.NewService(&failingListIndexerStore{failingEnabledIndexerStore{err: errors.New("unreachable")}})

	torrent := &qbt.Torrent{Hash: "season:show title:s01", Name: "Show Title S01", Progress: 1.0}
	_, _ = service.processEnsembleSeasonCandidate(t.Context(), state, searchCandidate{&searchSource{instanceID: state.opts.InstanceID}, torrent}, time.Now().UTC())
	require.False(t, state.torznabSearched)
}

func TestProcessEnsembleSeasonCandidate_WireRequest(t *testing.T) {
	t.Parallel()
	var mu sync.Mutex
	var params []url.Values
	tracker := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("t") != "caps" {
			mu.Lock()
			params = append(params, r.URL.Query())
			mu.Unlock()
		}
		w.Header().Set("Content-Type", "application/rss+xml")
		_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel></channel></rss>`))
	}))
	t.Cleanup(tracker.Close)

	indexers := make([]*models.TorznabIndexer, 0, 4)
	for id := 1; id <= 4; id++ {
		indexer := &models.TorznabIndexer{
			ID: id, Name: fmt.Sprintf("TV Indexer %d", id), Enabled: true, BaseURL: tracker.URL, Backend: models.TorznabBackendNative, TimeoutSeconds: 5,
			Capabilities: []string{"search", "tv-search", "tv-search-q", "tv-search-season"},
		}
		if id > 1 {
			indexer.Categories = []models.TorznabIndexerCategory{{IndexerID: id, CategoryID: 5000, CategoryName: "TV"}}
		}
		indexers = append(indexers, indexer)
	}

	service, state, _ := newEnsembleSearchState(t, nil, true)
	service.jackettService = newJackettServiceWithIndexers(indexers)
	state.resolvedTorznabIndexerIDs = []int{1, 2, 3, 4}

	torrent := &qbt.Torrent{
		Hash:     ensembleSeasonPseudoHash(ensembleGroupKey{normalizedTitle: "azure and compass ii", season: 2}),
		Name:     "Azure and Compass II S02",
		Progress: 1.0,
	}
	_, err := service.processEnsembleSeasonCandidate(t.Context(), state, searchCandidate{&searchSource{instanceID: state.opts.InstanceID}, torrent}, time.Now().UTC())
	require.NoError(t, err)

	mu.Lock()
	defer mu.Unlock()
	queries := make(map[string]int)
	categoryLists := make(map[string]int)
	for _, p := range params {
		queries[p.Get("q")]++
		categoryLists[p.Get("cat")]++
		require.Equal(t, "2", p.Get("season"))
		require.Empty(t, p.Get("ep"))
		require.Empty(t, p.Get("year"))
	}
	require.Equal(t, map[string]int{"Azure and Compass II": 4, "Azure & Compass II": 4}, queries)
	require.Equal(t, map[string]int{"5000,5010,5020,5030,5040,5045,5070,5080": 2, "5000": 6}, categoryLists)
}

func packSearchResult(title, guid string) jackett.SearchResult {
	return jackett.SearchResult{
		Indexer:     "Example",
		IndexerID:   10,
		Title:       title,
		DownloadURL: "https://example.invalid/" + guid + ".torrent",
		GUID:        guid,
		Size:        3 << 30,
	}
}

func TestApplyEnsembleSearchResults(t *testing.T) {
	t.Parallel()

	key := ensembleGroupKey{normalizedTitle: stringutils.NewDefaultNormalizer().Normalize("Show Title"), season: 1}
	torrent := &qbt.Torrent{Hash: ensembleSeasonPseudoHash(key), Name: "Show Title S01", Progress: 1.0}
	packResult := func(guid string) jackett.SearchResult {
		return packSearchResult("Show.Title.S01.1080p.WEB.H264-GRP", guid)
	}

	tests := []struct {
		name          string
		key           ensembleGroupKey
		results       []jackett.SearchResult
		applySuccess  bool
		existingHash  string
		wantDownloads []string
		wantAdded     int
		wantFailed    int
		wantSkipped   int
		wantReason    runresult.Reason
		wantDetail    string
	}{
		{
			name: "admits only same-title same-season packs",
			key:  key,
			results: []jackett.SearchResult{
				{Indexer: "Example", IndexerID: 10, Title: "Show.Title.S01E04.1080p.WEB.H264-GRP", GUID: "episode"},
				{Indexer: "Example", IndexerID: 10, Title: "Other.Show.S01.1080p.WEB.H264-GRP", GUID: "other-title"},
				{Indexer: "Example", IndexerID: 10, Title: "Show.Title.S02.1080p.WEB.H264-GRP", GUID: "other-season"},
				packResult("match"),
			},
			applySuccess:  true,
			wantDownloads: []string{"match"},
			wantAdded:     1,
		},
		{
			name: "stops after first successful add",
			key:  key,
			results: []jackett.SearchResult{
				packSearchResult("Show.Title.S01.1080p.WEB.H264-GRP", "first"),
				packSearchResult("Show.Title.S01.720p.WEB.H264-OTHER", "second"),
			},
			applySuccess:  true,
			wantDownloads: []string{"first"},
			wantAdded:     1,
		},
		{
			name: "caps apply attempts per group",
			key:  key,
			results: []jackett.SearchResult{
				packSearchResult("Show.Title.S01.1080p.WEB.H264-A", "a"),
				packSearchResult("Show.Title.S01.1080p.WEB.H264-B", "b"),
				packSearchResult("Show.Title.S01.1080p.WEB.H264-C", "c"),
				packSearchResult("Show.Title.S01.1080p.WEB.H264-D", "d"),
				packSearchResult("Show.Title.S01.1080p.WEB.H264-E", "e"),
			},
			applySuccess:  false,
			wantDownloads: []string{"a", "b", "c"},
			wantFailed:    1,
		},
		{
			name: "duplicate names across indexers share one cap slot",
			key:  key,
			results: []jackett.SearchResult{
				packSearchResult("Show.Title.S01.1080p.WEB.H264-GRP", "n1-indexer1"),
				packSearchResult("Show Title S01 1080p WEB H264-GRP", "n1-indexer2"),
				packSearchResult("Show.Title.S01.720p.WEB.H264-OTHER", "n2-indexer1"),
				packSearchResult("Show.Title.S01.1080p.WEB.H264-GRP", "n1-indexer3"),
				packSearchResult("Show.Title.S01.2160p.WEB.H265-THIRD", "n3-indexer1"),
			},
			applySuccess:  false,
			wantDownloads: []string{"n1-indexer1", "n2-indexer1", "n3-indexer1"},
			wantFailed:    1,
		},
		{
			name: "multi-season range packs are rejected",
			key:  key,
			results: []jackett.SearchResult{
				packSearchResult("Show.Title.S01-S05.1080p.WEB.H264-GRP", "range"),
			},
			wantSkipped: 1,
			wantReason:  runresult.NoMatch,
			wantDetail:  "no pack for this series and season",
		},
		{
			name:          "seasonless group admits any season pack",
			key:           ensembleGroupKey{normalizedTitle: stringutils.NewDefaultNormalizer().Normalize("Show Title"), season: 0},
			results:       []jackett.SearchResult{packResult("any-season")},
			applySuccess:  true,
			wantDownloads: []string{"any-season"},
			wantAdded:     1,
		},
		{
			name: "packs already in the client are not attempted",
			key:  key,
			results: []jackett.SearchResult{
				func() jackett.SearchResult {
					r := packResult("existing")
					r.InfoHashV1 = "deadbeef00000000000000000000000000000000"
					return r
				}(),
			},
			existingHash: "deadbeef00000000000000000000000000000000",
			wantSkipped:  1,
			wantReason:   runresult.NoMatch,
			wantDetail:   "season pack already in qBittorrent",
		},
		{
			name:        "no admissible results records a skip",
			key:         key,
			results:     []jackett.SearchResult{{Indexer: "Example", IndexerID: 10, Title: "Some.Movie.2024.1080p.BluRay.x264-GRP", GUID: "movie"}},
			wantSkipped: 1,
			wantReason:  runresult.NoMatch,
			wantDetail:  "no pack for this series and season",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			ctx := context.Background()
			var seeded []qbtstub.Torrent
			if tt.existingHash != "" {
				seeded = append(seeded, qbtstub.Torrent{Hash: tt.existingHash, Name: "Show.Title.S01.1080p.WEB.H264-GRP"})
			}
			service, state, _ := newEnsembleSearchState(t, seeded, true)

			torznab := newTorznabServer(t, 10)
			service.jackettService = torznab.jackett
			service.injection = newInjectionStandIn(func(_ context.Context, req *CrossSeedRequest) (*CrossSeedResponse, error) {
				require.NotEmpty(t, req.TorrentData)
				if !tt.applySuccess {
					return &CrossSeedResponse{Results: []InstanceCrossSeedResult{{Status: runresult.Error, Message: "add failed"}}}, nil
				}
				return &CrossSeedResponse{Success: true}, nil
			})

			groupTorrent := &qbt.Torrent{Hash: ensembleSeasonPseudoHash(tt.key), Name: torrent.Name, Progress: 1.0}
			service.applyEnsembleSearchResults(ctx, state, searchCandidate{&searchSource{instanceID: state.opts.InstanceID}, groupTorrent}, tt.key, "query", &jackett.SearchResponse{Results: torznab.downloadFromGUIDs(tt.results)}, time.Now().UTC())

			require.Equal(t, tt.wantDownloads, torznab.downloads(), "downloaded candidates mismatch")
			require.Equal(t, tt.wantAdded, state.run.CrossSeedsAdded)
			require.Equal(t, tt.wantFailed, state.run.TorrentsFailed)
			require.Equal(t, tt.wantSkipped, state.run.TorrentsSkipped)
			if tt.wantReason != (runresult.Reason{}) {
				results := searchResultsOf(state)
				require.NotEmpty(t, results)
				require.Equal(t, tt.wantReason, results[len(results)-1].Reason)
				require.Equal(t, tt.wantDetail, results[len(results)-1].Detail)
			}
		})
	}
}

func TestCanonicalReleaseNameKey(t *testing.T) {
	t.Parallel()

	require.Equal(t,
		canonicalReleaseNameKey("Stranger.Things.S05.2160p.NF.WEB-DL.DDP5.1.Atmos.H.265-Draken02"),
		canonicalReleaseNameKey("Stranger Things S05 2160p NF WEB-DL DDP 5.1 Atmos H.265-Draken02"))
	require.Equal(t,
		canonicalReleaseNameKey("Show.Title.S01.1080p.WEB.H264-GRP"),
		canonicalReleaseNameKey("Show Title S01 1080p WEB H264-GRP"))
	require.NotEqual(t,
		canonicalReleaseNameKey("Show.Title.S01.1080p.WEB.H264-GRP"),
		canonicalReleaseNameKey("Show.Title.S01.1080p.WEB.H264-OTHER"))
	require.Equal(t, canonicalReleaseNameKey("ab-c"), canonicalReleaseNameKey("a-bc"))

	require.NotEqual(t, canonicalReleaseNameKey("進撃の巨人"), canonicalReleaseNameKey("鬼滅の刃"))
}

func TestIsSeasonRangePack(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		want bool
	}{
		{"Hotellet.DANiSH.S01-S05.720p.WEB-DL.H.264", true},
		{"Show.Name.S01-05.1080p.WEB-DL", true},
		{"Show.Name.Season.1-5.1080p.WEB-DL", true},
		{"Show Name Season 1-5 1080p WEB-DL", true},
		{"Show.Title.S01.1080p.WEB.H264-GRP", false},
		{"Show.Title.S01E01.1080p.WEB.H264-GRP", false},
		{"Show.Title.S01E01-E10.1080p.WEB.H264-GRP", false},
		{"Show.Title.S02-S01.1080p.WEB.H264-GRP", false},
		{"Top.5-1.Countdown.S01.1080p.WEB.H264-GRP", false},
	}
	for _, tt := range tests {
		require.Equal(t, tt.want, isSeasonRangePack(tt.name), "name: %s", tt.name)
	}
}

func TestEnsembleSeasonDoesNotSkipSearchForMovieSequel(t *testing.T) {
	episodes := []*qbt.Torrent{
		{Hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", Name: "Copper.S02E01.1080p.WEB-DL-MOCK", Progress: 1},
		{Hash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", Name: "Copper.S02E02.1080p.WEB-DL-MOCK", Progress: 1},
		{Hash: "cccccccccccccccccccccccccccccccccccccccc", Name: "Copper.S02E03.1080p.WEB-DL-MOCK", Progress: 1},
	}
	pack := &qbt.Torrent{Hash: "dddddddddddddddddddddddddddddddddddddddd", Name: "Copper.Season.2.2008.1080p.WEB-DL-MOCK"}
	for _, tt := range []struct {
		name  string
		files qbt.TorrentFiles
		want  int
	}{
		{"movie", qbt.TorrentFiles{{Name: pack.Name + ".mkv"}}, 1},
		{"missing files", nil, 1},
		{"partial pack", qbt.TorrentFiles{{Name: "Copper.S02E01.mkv"}, {Name: "Copper.S02E02.mkv"}}, 1},
		{"pack", qbt.TorrentFiles{{Name: "Copper.S02E01.mkv"}, {Name: "Copper.S02E02.mkv"}, {Name: "Copper.S02E03.mkv"}}, 0},
	} {
		t.Run(tt.name, func(t *testing.T) {
			service := manualMatchTestService(t, &models.Instance{ID: 1, Name: "main"}, []qbt.Torrent{*pack}, map[string]qbt.TorrentFiles{pack.Hash: tt.files})
			virtual := service.buildEnsembleSeasonCandidates(t.Context(), 1, episodes, []*qbt.Torrent{pack}, nil)
			require.Len(t, virtual, tt.want)
		})
	}
}
