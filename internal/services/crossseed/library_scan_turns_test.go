// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	internalqb "github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/testutil"
	"github.com/autobrr/qui/internal/testutil/logbudget"
)

func TestLibraryScanSources_CancelEndsTheWorkOfEverySource(t *testing.T) {
	arrived, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	site := newCooldownSite(func(req siteRequest, w http.ResponseWriter) {
		if strings.Contains(req.query, "Show1") {
			once.Do(func() { close(arrived) })
			<-release
			return
		}
		answerNoMatch(req, w)
	})
	rig := newSourcesRig(t, site, "Movies", "TV", "Music")
	for _, library := range rig.libraries {
		label := map[string]string{"Movies": "Movie", "TV": "Show", "Music": "Album"}[library.name]
		library.add(label+"1", time.Hour)
		library.add(label+"2", 2*time.Hour)
	}
	ctx := t.Context()
	started, err := rig.svc.StartSearchRun(ctx, rig.manualOptions())
	require.NoError(t, err)
	select {
	case <-arrived:
	case <-time.After(10 * time.Second):
		t.Fatal("the second source was not searched")
	}

	status, err := rig.svc.GetSearchRunStatus(ctx)
	require.NoError(t, err)
	require.True(t, status.Running)
	require.Equal(t, 6, status.Run.TotalTorrents)
	require.Equal(t, rig.libraries[1].instanceID, status.CurrentTorrent.InstanceID)
	require.Equal(t, []models.SearchRunSource{
		{InstanceID: rig.libraries[0].instanceID, InstanceName: "Movies", State: models.SearchSourceSearching, TotalTorrents: 2, Processed: 1, TorrentsSkipped: 1, ReasonCounts: map[string]int{runresult.NoMatch.Code(): 1}, GazelleSummary: []models.CrossSeedGazelleSiteSummary{{Site: opsHost, Name: "Orpheus", Asked: 1}}},
		{InstanceID: rig.libraries[1].instanceID, InstanceName: "TV", State: models.SearchSourceSearching, TotalTorrents: 2, Processed: 1, ReasonCounts: map[string]int{}},
		{InstanceID: rig.libraries[2].instanceID, InstanceName: "Music", State: models.SearchSourceSearching, TotalTorrents: 2, ReasonCounts: map[string]int{}},
	}, status.Sources)
	require.Equal(t, status.Sources, status.Run.Sources)

	_, err = rig.svc.StartSearchRun(ctx, rig.manualOptions())
	require.ErrorIs(t, err, ErrSearchRunActive)
	_, err = rig.svc.StartSearchRun(ctx, SearchRunOptions{InstanceID: rig.libraries[2].instanceID, SitePick: rig.settings.SitePick})
	require.ErrorIs(t, err, ErrSearchRunActive)
	_, err = rig.svc.StartSearchRun(ctx, SearchRunOptions{
		InstanceID: rig.libraries[2].instanceID, SitePick: rig.settings.SitePick, SpecificHashes: []string{rig.libraries[2].sync.torrents[0].Hash},
	})
	require.ErrorIs(t, err, ErrSearchRunActive)
	_, err = rig.svc.startScheduledScan(ctx, rig.settings, rig.selection())
	require.ErrorIs(t, err, ErrSearchRunActive)

	rig.svc.CancelSearchRun()
	close(release)
	run := rig.finish(t, started.ID)
	require.Equal(t, models.CrossSeedSearchRunStatusCanceled, run.Status)
	require.Equal(t, []string{"Movie1", "Show1"}, rig.takeSearched())
	require.Len(t, rig.runs(t), 1)
	require.Len(t, rig.notifier.Events(), 1)
	status, err = rig.svc.GetSearchRunStatus(ctx)
	require.NoError(t, err)
	require.False(t, status.Running)
}

func TestLibraryScanSources_CancelBeforeTheFirstSearch(t *testing.T) {
	for _, tt := range []struct {
		name   string
		cancel func(*sourcesRig)
	}{
		{name: "while a library loads", cancel: func(rig *sourcesRig) {
			rig.sync.reading = func(instanceID int) {
				if instanceID == rig.libraries[1].instanceID {
					rig.svc.CancelSearchRun()
				}
			}
		}},
		{name: "while qui looks for a first search", cancel: func(rig *sourcesRig) {
			rig.sync.readingFiles = func(internalqb.FileListRead) error { rig.svc.CancelSearchRun(); return nil }
		}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			feed := newTorznabLog(t)
			rig := newSourcesRig(t, newCooldownSite(answerNoMatch), "Movies", "TV")
			indexerIDs := rig.useIndexers(t, feed, 2000)
			for n := range 3 {
				movie := movieAddedDaysAgo(n+1, fmt.Sprintf("Azure.Lantern.%d.1080p.WEB-DL.H.264-KIRI", 2020+n), 1)
				rig.libraries[0].hold(movie)
				require.NoError(t, rig.store.UpsertIndexerSearchHistory(t.Context(), rig.instanceID, movie.Hash, indexerIDs, time.Now().Add(-48*time.Hour).UTC()))
			}
			tt.cancel(rig)
			opts := rig.manualOptions()
			opts.Kind, opts.SitePick.IndexerIDs = models.CrossSeedSearchRunKindScheduled, indexerIDs
			started, err := rig.svc.StartSearchRun(t.Context(), opts)
			require.NoError(t, err)
			run := rig.finish(t, started.ID)
			require.Equal(t, models.CrossSeedSearchRunStatusCanceled, run.Status)
			require.Zero(t, run.Processed)
			require.Empty(t, feed.searched())
		})
	}
}

func TestLibraryScanSources_NoCombinedRunWhileTheFeatureIsOff(t *testing.T) {
	release := make(chan struct{})
	rig := newSourcesRig(t, newCooldownSite(func(req siteRequest, w http.ResponseWriter) {
		<-release
		answerNoMatch(req, w)
	}), "Movies", "TV")
	rig.libraries[0].add("Movie1", time.Hour)
	rig.libraries[1].add("Show1", time.Hour)
	require.NoError(t, rig.db.Close())
	rig.open(t, rig.path, "someOtherFeature")
	var reads atomic.Int32
	rig.sync.reading = func(int) { reads.Add(1) }

	_, err := rig.svc.StartSearchRun(t.Context(), rig.manualOptions())
	require.ErrorIs(t, err, ErrInvalidRequest)
	_, err = rig.svc.startScheduledScan(t.Context(), rig.settings, rig.selection())
	require.ErrorIs(t, err, ErrInvalidRequest)
	_, err = rig.svc.startScheduledScan(t.Context(), rig.settings, []int{0})
	require.ErrorIs(t, err, ErrInvalidRequest)
	require.Empty(t, rig.runs(t))
	require.Empty(t, rig.takeSearched())
	require.Zero(t, reads.Load(), "qui does not ask qBittorrent either")
	last, _, err := rig.store.LastScheduledSearchRun(t.Context())
	require.NoError(t, err)
	require.True(t, last.IsZero())

	var single *models.CrossSeedSearchRun
	logbudget.AssertSilent(t, func() { single, err = rig.svc.startScheduledScan(t.Context(), rig.settings, rig.selection()[:1]) }, "failed to save the start")
	require.NoError(t, err)
	status, err := rig.svc.GetSearchRunStatus(t.Context())
	require.NoError(t, err)
	require.True(t, status.Running)
	require.Positive(t, reads.Load())
	body, err := json.Marshal(status)
	require.NoError(t, err)
	require.NotContains(t, string(body), `"sources"`)
	close(release)
	require.Equal(t, models.CrossSeedSearchRunStatusSuccess, rig.finish(t, single.ID).Status)
	require.Equal(t, []string{"Movie1"}, rig.takeSearched())
	turns, err := rig.store.LibraryScanTurns(t.Context())
	require.NoError(t, err)
	require.Empty(t, turns, "a run over one instance keeps no turns")

	rig.restart(t)
	require.Equal(t, []string{"Show1"}, rig.searchedByRun(t, rig.scheduled), "the same start works with the feature on")
}

func TestLibraryScanSources_EpisodesOnTwoSourcesFormNoSeasonGroup(t *testing.T) {
	feed := newTorznabLog(t)
	rig := newSourcesRig(t, newCooldownSite(answerNoMatch), "Movies", "TV")
	rig.svc.jackettService = newJackettServiceWithIndexers([]*models.TorznabIndexer{{
		ID: 1, Name: "TV Indexer", Enabled: true, BaseURL: feed.server.URL, Backend: models.TorznabBackendNative, TimeoutSeconds: 5,
		Capabilities: []string{"search", "tv-search", "tv-search-q", "tv-search-season"},
		Categories:   []models.TorznabIndexerCategory{{IndexerID: 1, CategoryID: 5000, CategoryName: "TV"}},
	}})
	_, err := rig.store.UpsertSettings(t.Context(), &models.CrossSeedAutomationSettings{SeasonPackAutomationEnabled: true})
	require.NoError(t, err)
	rig.settings.SitePick = models.SitePick{}
	rig.settings.SkipIndividualEpisodes = true
	hold := func(library *sourceLibrary, episode int) {
		library.hold(movieAddedDaysAgo(library.instanceID*10+episode, fmt.Sprintf("Azure.Compass.S01E%02d.1080p.WEB.H264-KIRI", episode), 1))
	}
	hold(rig.libraries[0], 1)
	hold(rig.libraries[0], 2)
	hold(rig.libraries[1], 3)

	require.Zero(t, rig.scheduled(t).TotalTorrents)
	require.Empty(t, feed.searched())

	hold(rig.libraries[1], 1)
	hold(rig.libraries[1], 2)
	require.Equal(t, 1, rig.scheduled(t).TotalTorrents, "three episodes on one instance are one Search candidate")
	require.Len(t, feed.searched(), 1)
}

func TestLibraryScanSources_AFailedSaveOfATurn(t *testing.T) {
	setup := func(t *testing.T, answer func(*sourcesRig)) *sourcesRig {
		var rig *sourcesRig
		rig = newSourcesRig(t, newCooldownSite(func(req siteRequest, w http.ResponseWriter) {
			if strings.Contains(req.query, "Show1") {
				answer(rig)
			}
			answerNoMatch(req, w)
		}), "Movies", "TV")
		rig.settings.ScheduleMaxSearches = 2
		rig.libraries[0].add("Movie1", time.Hour)
		rig.searchedLongAgo(t, rig.libraries[1].instanceID, rig.libraries[1].add("Show1", time.Hour))
		_, err := rig.db.ExecContext(t.Context(), `CREATE TRIGGER fail_turn BEFORE INSERT ON cross_seed_library_scan_turns
			BEGIN SELECT RAISE(ABORT, 'database is locked'); END`)
		require.NoError(t, err)
		return rig
	}
	t.Run("is made good after the next search", func(t *testing.T) {
		rig := setup(t, func(rig *sourcesRig) {
			_, err := rig.db.ExecContext(context.Background(), `DROP TRIGGER fail_turn`)
			assert.NoError(t, err)
		})
		require.Nil(t, rig.scheduled(t).ErrorMessage)
		turns, err := rig.store.LibraryScanTurns(t.Context())
		require.NoError(t, err)
		require.Equal(t, map[models.LibraryScanQueue]int{
			models.LibraryScanFirstSearches: rig.libraries[0].instanceID, models.LibraryScanRepeats: rig.libraries[1].instanceID,
		}, turns)
	})
	t.Run("that lasts is an error of the run and does not hold back the other position", func(t *testing.T) {
		rig := setup(t, func(rig *sourcesRig) {
			_, dropErr := rig.db.ExecContext(context.Background(), `DROP TRIGGER fail_turn`)
			_, createErr := rig.db.ExecContext(context.Background(), `CREATE TRIGGER fail_first BEFORE INSERT ON cross_seed_library_scan_turns
				WHEN NEW.queue = 'first_searches' BEGIN SELECT RAISE(ABORT, 'database is locked'); END`)
			assert.NoError(t, errors.Join(dropErr, createErr))
		})
		run := rig.scheduled(t)
		require.Equal(t, models.CrossSeedSearchRunStatusSuccess, run.Status)
		require.NotNil(t, run.ErrorMessage)
		require.Contains(t, *run.ErrorMessage, "failed to save which instance the next run starts with")
		turns, err := rig.store.LibraryScanTurns(t.Context())
		require.NoError(t, err)
		require.Equal(t, map[models.LibraryScanQueue]int{models.LibraryScanRepeats: rig.libraries[1].instanceID}, turns)
	})
}

func TestLibraryScanSources_CachedTorznabAnswerSpendsATurnAndASearch(t *testing.T) {
	feed := newTorznabLog(t)
	rig := newSourcesRig(t, newCooldownSite(answerNoMatch), "Movies", "TV", "Music")
	indexerID := rig.useIndexers(t, feed, 2000)[0]
	for i, library := range rig.libraries {
		name := "Brass.Lantern.2023.1080p.WEB-DL.H.264-KIRI"
		if i == 2 {
			name = "Dusk.Meridian.2021.1080p.WEB-DL.H.264-KIRI"
		}
		library.hold(movieAddedDaysAgo(i+1, name, 1))
	}
	state := rig.runWithoutInterval(t, 2, indexerID)
	run := state.run

	require.Equal(t, []string{"Brass"}, feed.searched(), "TV gets the cached answer")
	require.Equal(t, 2, run.Processed)
	require.Equal(t, 1, run.WaitingTorrents, "the cached search used the second and last place")
	turns, err := rig.store.LibraryScanTurns(t.Context())
	require.NoError(t, err)
	require.Equal(t, map[models.LibraryScanQueue]int{models.LibraryScanFirstSearches: rig.libraries[1].instanceID}, turns)
}

func TestLibraryScanSources_TheLookAheadKeepsTheLibraryOfEachInstanceForASecond(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		movies, shows := &scheduleSyncManager{}, &scheduleSyncManager{}
		svc := testService(t, Parts{Sync: &sourcesSync{listsCopies: true, libraries: map[int]*scheduleSyncManager{1: movies, 2: shows}}})
		ahead := context.WithValue(t.Context(), libraryRowsKey{}, &keptLibraryRows{byInstance: map[int]libraryRead{}})
		held := func() []string {
			var names []string
			for _, instanceID := range []int{1, 2} {
				rows, err := svc.libraryRows(ahead, instanceID)
				require.NoError(t, err)
				for _, row := range rows {
					names = append(names, row.Name)
				}
			}
			return names
		}

		movies.torrents, shows.torrents = []qbt.Torrent{{Name: "Azure"}}, []qbt.Torrent{{Name: "Brass"}}
		require.Equal(t, []string{"Azure", "Brass"}, held())
		movies.torrents, shows.torrents = []qbt.Torrent{{Name: "Cobalt"}}, []qbt.Torrent{{Name: "Dusk"}}
		time.Sleep(time.Second - time.Nanosecond)
		require.Equal(t, []string{"Azure", "Brass"}, held())
		time.Sleep(time.Nanosecond)
		require.Equal(t, []string{"Cobalt", "Dusk"}, held())
	})
}

func pacedSources(t *testing.T, site *cooldownSite, slots *gazellemusic.RequestSlots, interval, sourceCount int) (*Service, *searchRunState) {
	t.Helper()
	const candidates = 6
	sync := &sourcesSync{libraries: map[int]*scheduleSyncManager{}}
	sources := make([]*searchSource, 0, sourceCount)
	instances := map[int]*models.Instance{}
	for i := range sourceCount {
		library := &sourceLibrary{instanceID: i + 1, sync: &scheduleSyncManager{}}
		library.sync.filesByHash = map[string]qbt.TorrentFiles{}
		library.addAs(fmt.Sprintf("%040x", 900+i), "Skipped", ".mkv", otherTracker, 0)
		for n := range candidates / sourceCount {
			library.add(fmt.Sprintf("Album%d", n*sourceCount+i+1), 0)
		}
		sync.libraries[library.instanceID] = library.sync
		instances[library.instanceID] = &models.Instance{ID: library.instanceID, IsActive: true}
		source := &searchSource{instanceID: library.instanceID, loaded: true}
		for n := range library.sync.torrents {
			source.queue = append(source.queue, &library.sync.torrents[n])
		}
		sources = append(sources, source)
	}
	svc := testService(t, Parts{
		Instances: &fakeInstanceStore{instances: instances},
		Settings:  fixedSettings{settings: &models.CrossSeedAutomationSettings{GazelleEnabled: true, OrpheusAPIKey: "ops-key"}},
		Sync:      sync, GazelleRoute: fakeGazelleRoute("http://ops.test", testutil.ServeInProcess(site)),
	})
	svc.gazelleSlots = slots
	ops := mustGazelleSite(t, opsHost)
	return svc, &searchRunState{
		history: &collectedResults{}, run: &models.CrossSeedSearchRun{}, sources: sources, source: sources[0], clients: svc.newClientChecks(),
		opts:           SearchRunOptions{SitePick: models.SitePick{GazelleSites: []string{opsHost}}, InstanceIDs: make([]int, sourceCount), Kind: models.CrossSeedSearchRunKindManual, IntervalSeconds: interval},
		gazelleClients: &gazelleClientSet{byHost: map[string]*gazellemusic.Client{opsHost: svc.newGazelleClient(ops, "ops-key")}},
	}
}

func searchTimes(t *testing.T, slots func() *gazellemusic.RequestSlots, interval, sourceCount int, change ...func(*searchRunState)) []time.Duration {
	t.Helper()
	var at []time.Duration
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		site := newCooldownSite(func(req siteRequest, w http.ResponseWriter) {
			if req.action == "browse" {
				at = append(at, time.Since(start))
			}
			answerNoMatch(req, w)
		})
		svc, state := pacedSources(t, site, slots(), interval, sourceCount)
		for _, apply := range change {
			apply(state)
		}
		require.NoError(t, svc.searchInTurns(t.Context(), state))
	})
	return at
}

func TestLibraryScanSources_OnePaceAcrossSources(t *testing.T) {
	everyMinute := []time.Duration{0, time.Minute, 2 * time.Minute, 3 * time.Minute, 4 * time.Minute, 5 * time.Minute}
	require.Equal(t, everyMinute, searchTimes(t, gazellemusic.NewUnpacedRequestSlots, minSearchIntervalSecondsTorznab, 1))
	require.Equal(t, everyMinute, searchTimes(t, gazellemusic.NewUnpacedRequestSlots, minSearchIntervalSecondsTorznab, 3),
		"the interval runs between every two searches, and a skipped torrent adds none")

	var scheduled *searchRunState
	require.Equal(t, everyMinute[:4], searchTimes(t, gazellemusic.NewUnpacedRequestSlots, minSearchIntervalSecondsTorznab, 3, func(state *searchRunState) {
		state.opts.Kind, state.opts.ScheduleMaxSearches, state.queue = models.CrossSeedSearchRunKindScheduled, 4, models.LibraryScanRepeats
		scheduled = state
	}), "a scheduled run keeps the same interval and stops at the shared limit")
	require.Equal(t, 2, scheduled.run.WaitingTorrents)

	alone := searchTimes(t, gazellemusic.NewRequestSlots, 0, 1)
	require.Len(t, alone, 6)
	require.Greater(t, alone[5], 10*time.Second, "the site paces the run")
	require.Equal(t, alone, searchTimes(t, gazellemusic.NewRequestSlots, 0, 3), "with only RED and OPS, three sources go no faster than one")
}
