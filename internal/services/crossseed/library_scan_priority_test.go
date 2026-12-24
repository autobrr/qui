// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"errors"
	"fmt"
	"net/http"
	"slices"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	internalqb "github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/activity"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
	"github.com/autobrr/qui/internal/services/jackett"
)

func (l *sourceLibrary) hold(torrent qbt.Torrent) {
	l.sync.torrents = append(l.sync.torrents, torrent)
	l.sync.filesByHash[torrent.Hash] = qbt.TorrentFiles{{Name: torrent.Name + ".mkv", Size: torrent.Size}}
}

func (r *sourcesRig) useIndexers(t *testing.T, feed *torznabLog, categories ...int) []int {
	t.Helper()
	return r.useIndexersOn(t, slices.Repeat([]*torznabLog{feed}, len(categories)), categories...)
}

func (r *sourcesRig) useIndexersOn(t *testing.T, feeds []*torznabLog, categories ...int) []int {
	t.Helper()
	store, err := models.NewTorznabIndexerStore(r.db, make([]byte, 32))
	require.NoError(t, err)
	ids := make([]int, 0, len(categories))
	indexers := make([]*models.TorznabIndexer, 0, len(categories))
	for i, category := range categories {
		name := fmt.Sprintf("Indexer %d", len(ids)+1)
		indexer, err := store.Create(t.Context(), name, feeds[i].server.URL, "api-key", nil, nil, true, 0, 5)
		require.NoError(t, err)
		ids = append(ids, indexer.ID)
		indexers = append(indexers, &models.TorznabIndexer{
			ID: indexer.ID, Name: name, Enabled: true, BaseURL: feeds[i].server.URL, Backend: models.TorznabBackendNative, TimeoutSeconds: 5,
			Capabilities: []string{"search", "movie-search", "music-search"},
			Categories:   []models.TorznabIndexerCategory{{IndexerID: indexer.ID, CategoryID: category, CategoryName: "Category"}},
		})
	}
	r.svc.jackettService = jackett.NewService(&failingEnabledIndexerStore{indexers: indexers}, jackett.WithMinRequestInterval(time.Millisecond),
		jackett.WithSearchCache(models.NewTorznabSearchCacheStore(r.db), jackett.SearchCacheConfig{TTL: time.Hour}))
	return ids
}

func TestLibraryScanSources_OnlyASiteThatTakesTheMovieMakesAFirstSearch(t *testing.T) {
	for _, tt := range []struct {
		name       string
		categories []int
		want       []string
	}{
		{name: "neither Orpheus nor a new indexer takes the movie", categories: []int{2000, 3000}, want: []string{"Ember", "Azure", "Brass", "Cobalt", "Dusk"}},
		{name: "a new indexer takes the movie", categories: []int{2000, 2000}, want: []string{"Brass", "Ember", "Cobalt", "Azure", "Dusk"}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			feed := newTorznabLog(t)
			rig := newSourcesRig(t, newCooldownSite(answerNoMatch), "Movies", "TV")
			indexerIDs := rig.useIndexers(t, feed, tt.categories...)
			rig.settings.SitePick = models.SitePick{IndexerIDs: indexerIDs, GazelleSites: []string{opsHost}}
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

func TestLibraryScanSources_AFirstSearchIsDecidedByTheSitesThatTheSearchAsks(t *testing.T) {
	for _, tt := range []struct {
		name                         string
		copyAtCheck, checked, copied bool
		want                         string
	}{
		{name: "a copy from the new indexer is gone since the check", copyAtCheck: true, checked: true, want: "Ember"},
		{name: "a copy from the new indexer came after the check", checked: true, copied: true, want: "Azure"},
		{name: "a copy from the new indexer and no check", copied: true, want: "Ember"},
		{name: "no copy and no check", want: "Azure"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			searched, newIndexer := newTorznabLog(t), newTorznabLog(t)
			rig := newSourcesRig(t, newCooldownSite(answerNoMatch), "Books", "Movies", "TV")
			indexerIDs := rig.useIndexersOn(t, []*torznabLog{searched, newIndexer}, 2000, 2000)
			movies := rig.libraries[1]
			rig.sync.listsCopies = true
			azure, copied := movieAddedDaysAgo(1, "Azure.Lantern.2023.1080p.WEB-DL.H.264-KIRI", 2), movieAddedDaysAgo(2, "Azure.Lantern.2023.1080p.WEB-DL.H.264-KIRI", 1)
			azure.Tracker, copied.Tracker = otherTracker, "https://indexer2.invalid/announce"
			hold := func(withCopy bool) {
				movies.sync.torrents = nil
				movies.hold(azure)
				if withCopy {
					movies.hold(copied)
				}
			}
			if hold(tt.copyAtCheck); tt.checked {
				_, err := rig.svc.AnalyzeTorrentForSearch(t.Context(), movies.instanceID, mustParseHash(t, azure.Hash))
				require.NoError(t, err)
				require.NoError(t, rig.svc.contentFilterFacts(t.Context(), movies.instanceID, azure.Hash).err)
			}
			hold(tt.copied)
			require.NoError(t, rig.store.UpsertIndexerSearchHistory(t.Context(), movies.instanceID, azure.Hash, indexerIDs[:1], time.Now().Add(-48*time.Hour).UTC()))
			rig.libraries[2].hold(movieAddedDaysAgo(9, "Ember.Meridian.2021.1080p.WEB-DL.H.264-KIRI", 9))
			rig.settings.SitePick = models.SitePick{IndexerIDs: indexerIDs}

			rig.scheduled(t)
			require.Equal(t, []string{tt.want}, searched.searched())
			require.Equal(t, []string{tt.want}, newIndexer.searched(), "a first search reaches the new indexer")
		})
	}
}

func TestLibraryScanSources_AFailedCheckMakesNoRepeat(t *testing.T) {
	failure := errors.New("qBittorrent did not answer")
	for _, tt := range []struct {
		name       string
		categories []int
		sites      []string
		fails      func(sync *sourcesSync)
		next       int
	}{
		{name: "the content check of a new indexer", categories: []int{2000, 2000}, fails: func(sync *sourcesSync) {
			reads := 0
			sync.readingHash = func() error {
				if reads++; reads == 1 {
					return failure
				}
				return nil
			}
		}},
		{name: "the music check of Orpheus", categories: []int{2000}, sites: []string{opsHost}, next: 1, fails: func(sync *sourcesSync) {
			failed := false
			sync.readingFiles = func(read internalqb.FileListRead) error {
				if failed || !read.Failures {
					return nil
				}
				failed = true
				return failure
			}
		}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			feed := newTorznabLog(t)
			rig := newSourcesRig(t, newCooldownSite(answerNoMatch), "Movies", "TV")
			indexerIDs := rig.useIndexers(t, feed, tt.categories...)
			rig.settings.SitePick = models.SitePick{IndexerIDs: indexerIDs, GazelleSites: tt.sites}
			azure := movieAddedDaysAgo(1, "Azure.Lantern.2023.1080p.WEB-DL.H.264-KIRI", 1)
			rig.libraries[0].hold(azure)
			rig.libraries[tt.next].hold(movieAddedDaysAgo(2, "Brass.Lantern.2023.1080p.WEB-DL.H.264-KIRI", 2))
			longAgo := time.Now().Add(-48 * time.Hour).UTC()
			require.NoError(t, rig.store.UpsertIndexerSearchHistory(t.Context(), rig.instanceID, azure.Hash, indexerIDs[:1], longAgo))
			tt.fails(rig.sync)

			run := rig.scheduled(t)
			require.Equal(t, []string{"Brass"}, feed.searched(), "the failed check counts for one torrent")
			require.Empty(t, rig.takeSearched())
			require.Equal(t, 1, run.TorrentsFailed)
			require.Zero(t, run.WaitingTorrents, "the search uses the failed check, and the torrent does not wait as a repeat")
			turns, err := rig.store.LibraryScanTurns(t.Context())
			require.NoError(t, err)
			require.Equal(t, map[models.LibraryScanQueue]int{models.LibraryScanFirstSearches: rig.libraries[tt.next].instanceID}, turns)
			history, err := rig.store.GetIndexerSearchHistory(t.Context(), rig.instanceID, azure.Hash)
			require.NoError(t, err)
			require.Equal(t, map[int]time.Time{indexerIDs[0]: longAgo}, history, "a failed check starts no cooldown")
			_, found, err := rig.store.GetSearchHistory(t.Context(), rig.instanceID, azure.Hash)
			require.NoError(t, err)
			require.False(t, found, "a failed check starts no cooldown")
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
	r.activity.Publish(activity.Event{Kind: activity.KindCrossSeedSearch, InstanceID: r.instanceID})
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
			require.EqualValues(t, 2, rig.sync.exports.Load(), "one export for each search")
		})
	}
}
