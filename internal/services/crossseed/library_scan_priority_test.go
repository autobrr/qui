// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"fmt"
	"net/http"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
	"github.com/autobrr/qui/internal/services/jackett"
)

func (l *sourceLibrary) hold(torrent qbt.Torrent) {
	l.sync.torrents = append(l.sync.torrents, torrent)
	l.sync.filesByHash[torrent.Hash] = qbt.TorrentFiles{{Name: torrent.Name + ".mkv", Size: torrent.Size}}
}

func (r *sourcesRig) useIndexers(t *testing.T, feed *torznabLog, categories ...int) []int {
	t.Helper()
	store, err := models.NewTorznabIndexerStore(r.db, make([]byte, 32))
	require.NoError(t, err)
	ids := make([]int, 0, len(categories))
	indexers := make([]*models.TorznabIndexer, 0, len(categories))
	for _, category := range categories {
		name := fmt.Sprintf("Indexer %d", len(ids)+1)
		indexer, err := store.Create(t.Context(), name, feed.server.URL, "api-key", nil, nil, true, 0, 5)
		require.NoError(t, err)
		ids = append(ids, indexer.ID)
		indexers = append(indexers, &models.TorznabIndexer{
			ID: indexer.ID, Name: name, Enabled: true, BaseURL: feed.server.URL, Backend: models.TorznabBackendNative, TimeoutSeconds: 5,
			Capabilities: []string{"search", "movie-search", "music-search"},
			Categories:   []models.TorznabIndexerCategory{{IndexerID: indexer.ID, CategoryID: category, CategoryName: "Category"}},
		})
	}
	r.svc.jackettService = jackett.NewService(&failingEnabledIndexerStore{indexers: indexers}, jackett.WithMinRequestInterval(time.Millisecond),
		jackett.WithSearchCache(models.NewTorznabSearchCacheStore(r.db), jackett.SearchCacheConfig{TTL: time.Hour}))
	return ids
}

func TestLibraryScanSources_OnlyASiteThatTakesTheMovieMakesAFirstSearch(t *testing.T) {
	repeatsLast := []string{"Ember", "Azure", "Brass", "Cobalt", "Dusk"}
	for _, tt := range []struct {
		name       string
		categories []int
		gazelle    []string
		want       []string
	}{
		{name: "Orpheus takes no movie", categories: []int{2000}, gazelle: []string{opsHost}, want: repeatsLast},
		{name: "a new indexer takes no movie", categories: []int{2000, 3000}, want: repeatsLast},
		{name: "a new indexer takes movies", categories: []int{2000, 2000}, want: []string{"Brass", "Ember", "Cobalt", "Azure", "Dusk"}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			feed := newTorznabLog(t)
			rig := newSourcesRig(t, newCooldownSite(answerNoMatch), "Movies", "TV")
			indexerIDs := rig.useIndexers(t, feed, tt.categories...)
			rig.settings.SitePick = models.SitePick{IndexerIDs: indexerIDs, GazelleSites: tt.gazelle}
			longAgo := time.Now().Add(-48 * time.Hour).UTC()
			for i, title := range []string{"Azure", "Brass", "Cobalt", "Dusk"} {
				torrent := movieAddedDaysAgo(i+1, title+".Lantern.2023.1080p.WEB-DL.H.264-KIRI", i+1)
				rig.libraries[0].hold(torrent)
				searched := indexerIDs[:1]
				if title == "Azure" || title == "Dusk" {
					searched = indexerIDs
					rig.searchedLongAgo(t, rig.instanceID, torrent.Hash)
				}
				require.NoError(t, rig.store.UpsertIndexerSearchHistory(t.Context(), rig.instanceID, torrent.Hash, searched, longAgo))
			}
			rig.libraries[1].hold(movieAddedDaysAgo(9, "Ember.Meridian.2021.1080p.WEB-DL.H.264-KIRI", 9))

			for _, want := range tt.want {
				require.Equal(t, models.CrossSeedSearchRunStatusSuccess, rig.scheduled(t).Status)
				require.Equal(t, []string{want}, feed.searched())
			}
			require.Empty(t, rig.takeSearched())
		})
	}
}

func (r *sourcesRig) runWithoutInterval(t *testing.T, limit, indexerID int) *searchRunState {
	t.Helper()
	run, err := r.store.CreateSearchRun(t.Context(), &models.CrossSeedSearchRun{
		InstanceID: r.instanceID, Kind: models.CrossSeedSearchRunKindScheduled, Status: models.CrossSeedSearchRunStatusRunning, StartedAt: time.Now().UTC(),
	})
	require.NoError(t, err)
	state := &searchRunState{
		history: &collectedResults{}, run: run,
		opts: SearchRunOptions{
			InstanceID: r.instanceID, InstanceIDs: r.selection(), CooldownMinutes: minSearchCooldownMinutes,
			Kind: models.CrossSeedSearchRunKindScheduled, ScheduleMaxSearches: limit, ScheduleMaxAgeDays: 14,
		},
		gazelleClients:            &gazelleClientSet{byHost: map[string]*gazellemusic.Client{opsHost: r.svc.newGazelleClient(mustGazelleSite(t, opsHost), "ops-key")}},
		resolvedTorznabIndexerIDs: []int{indexerID},
	}
	runSearchLoopToCompletion(t, r.svc, state)
	return state
}

func TestLibraryScanSources_ARefusedKeyMakesNoFirstSearch(t *testing.T) {
	for _, tt := range []struct {
		name   string
		answer func(siteRequest, http.ResponseWriter)
		want   []string
	}{
		{name: "a working key", answer: answerNoMatch, want: []string{"Azure", "Brass"}},
		{name: "a refused key", answer: func(_ siteRequest, w http.ResponseWriter) { w.WriteHeader(http.StatusUnauthorized) }, want: []string{"Azure", "Cobalt"}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			feed := newTorznabLog(t)
			rig := newSourcesRig(t, newCooldownSite(tt.answer), "Movies", "TV", "Music")
			indexerID := rig.useIndexers(t, feed, 3000)[0]
			rig.libraries[0].add("Azure", time.Hour)
			brass := rig.libraries[1].add("Brass", time.Hour)
			rig.libraries[2].add("Cobalt", time.Hour)
			require.NoError(t, rig.store.UpsertIndexerSearchHistory(t.Context(), rig.libraries[1].instanceID, brass, []int{indexerID}, time.Now().Add(-48*time.Hour).UTC()))

			state := rig.runWithoutInterval(t, 2, indexerID)
			require.Equal(t, tt.want, feed.searched(), "Orpheus never searched Brass, which counts only while qui can ask Orpheus")
			require.Equal(t, 1, state.run.WaitingTorrents)
		})
	}
}
