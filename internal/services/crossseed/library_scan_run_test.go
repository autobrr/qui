// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"fmt"
	"net/http"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/notifications"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/testutil/logbudget"
)

const (
	agedAlbum   = "Lumen Harbor - Quiet Tides (2024) [FLAC]"
	recentAlbum = "Cedar Vale - Low Lanterns (2023) [FLAC]"
	newestAlbum = "North Pier - Glass Weather (2022) [FLAC]"
	middleAlbum = "Slate Garden - Open Rooms (2021) [FLAC]"
)

func albumAddedDaysAgo(n int, name string, days int) qbt.Torrent {
	torrent := movieAddedDaysAgo(n, name, days)
	torrent.Tracker = otherTracker
	return torrent
}

func newLibraryRunRig(t *testing.T, dbName string, site *cooldownSite, torrents ...qbt.Torrent) *gazellePaceRig {
	t.Helper()
	rig := newGazellePaceRig(t, dbName, torrents, map[string]*cooldownSite{opsHost: site})
	copy(rig.f.qbt.torrents, torrents)
	rig.saveSearchSettings(t, models.SitePick{GazelleSites: []string{opsHost}}, 0)
	return rig
}

func (f *scheduleFixture) stopRunAtCleanup(t *testing.T) {
	t.Helper()
	t.Cleanup(func() {
		if f.svc.searchRunActive() {
			f.svc.CancelSearchRun()
			f.waitRunEnd(t)
		}
	})
}

func (r *gazellePaceRig) searchedNames(t *testing.T, run *models.CrossSeedSearchRun) []string {
	t.Helper()
	page, err := r.f.svc.SearchRunResults(t.Context(), run.ID, runhistory.Query{})
	require.NoError(t, err)
	require.Len(t, page.Results, run.Processed)
	require.Equal(t, runhistory.ClassCounts{Skipped: run.TorrentsSkipped}, page.ClassCounts)
	slices.SortFunc(page.Results, func(a, b runhistory.Line) int { return cmp.Compare(a.Seq, b.Seq) })
	names := make([]string, 0, len(page.Results))
	for _, line := range page.Results {
		require.Equal(t, runresult.NoMatch.Code(), line.Reason)
		names = append(names, line.TorrentName)
	}
	return names
}

func TestLibraryScan_ManualRunKeepsTheLibraryOrderAndTheHistoryOfItsInstance(t *testing.T) {
	site := newCooldownSite(answerNoMatch)
	rig := newLibraryRunRig(t, "library-run-manual", site,
		albumAddedDaysAgo(1, agedAlbum, 30),
		albumAddedDaysAgo(2, recentAlbum, 3),
		albumAddedDaysAgo(3, newestAlbum, 1),
		albumAddedDaysAgo(4, recentAlbum, 2),
	)

	var first *models.CrossSeedSearchRun
	logbudget.AssertSilent(t, func() { first = rig.finishedRun(t, rig.startManual(t).ID) }, "failed to update", "failed to propagate", "prefilter")
	require.Equal(t, models.CrossSeedSearchRunStatusSuccess, first.Status)
	require.Equal(t, 3, first.TotalTorrents, "two copies of one album are one search")
	require.Equal(t, []string{agedAlbum, recentAlbum, newestAlbum}, rig.searchedNames(t, first))
	require.Len(t, requestsOf(site.seen(), "browse"), 3)
	for n := range 4 {
		_, found, err := rig.f.store.GetSearchHistory(t.Context(), rig.f.instanceID, fmt.Sprintf("%040x", n+1))
		require.NoError(t, err)
		require.True(t, found, "torrent %d waits for its Cooldown", n+1)
	}

	second := rig.finishedRun(t, rig.startManual(t).ID)
	require.Equal(t, models.CrossSeedSearchRunStatusSuccess, second.Status)
	require.Zero(t, second.TotalTorrents)
	require.Empty(t, rig.searchedNames(t, second))
	require.Equal(t, 2, rig.f.events(notifications.EventCrossSeedSearchSucceeded), "each manual run sends its summary")

	other, err := rig.f.svc.instanceStore.(*models.InstanceStore).Create(t.Context(), "Other", "http://localhost:8081", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	started, err := rig.f.svc.StartSearchRun(t.Context(), SearchRunOptions{InstanceID: other.ID, SitePick: models.SitePick{GazelleSites: []string{opsHost}}})
	require.NoError(t, err)
	onOther := rig.finishedRun(t, started.ID)
	require.Equal(t, other.ID, onOther.InstanceID)
	require.Equal(t, []string{agedAlbum, recentAlbum, newestAlbum}, rig.searchedNames(t, onOther), "the same torrents on another instance have their own Cooldown")
}

func TestLibraryScan_RunSearchesTheTorrentsThatWereDueAtItsStart(t *testing.T) {
	var rig *gazellePaceRig
	setLastSearch := func(n int, at time.Time) error {
		return rig.f.store.UpsertSearchHistory(t.Context(), rig.f.instanceID, fmt.Sprintf("%040x", n), at.UTC())
	}
	var changeHistory sync.Once
	site := newCooldownSite(func(req siteRequest, w http.ResponseWriter) {
		changeHistory.Do(func() {
			assert.NoError(t, setLastSearch(2, time.Now()))
			assert.NoError(t, setLastSearch(3, time.Now().Add(-48*time.Hour)))
		})
		answerNoMatch(req, w)
	})
	rig = newLibraryRunRig(t, "library-run-due-at-start", site,
		albumAddedDaysAgo(1, agedAlbum, 1),
		albumAddedDaysAgo(2, recentAlbum, 2),
		albumAddedDaysAgo(3, newestAlbum, 3),
	)
	require.NoError(t, setLastSearch(3, time.Now()))

	run := rig.finishedRun(t, rig.startManual(t).ID)
	require.Equal(t, models.CrossSeedSearchRunStatusSuccess, run.Status)
	require.Equal(t, 2, run.TotalTorrents)
	require.Equal(t, []string{agedAlbum, recentAlbum}, rig.searchedNames(t, run), "a Cooldown that starts or ends during the run waits for the next run")
	require.Len(t, requestsOf(site.seen(), "browse"), 2)
}

func TestLibraryScan_ScheduledRunPutsUnsearchedTorrentsFirstAndStopsAtItsLimit(t *testing.T) {
	site := newCooldownSite(answerNoMatch)
	rig := newLibraryRunRig(t, "library-run-scheduled", site,
		albumAddedDaysAgo(1, agedAlbum, 30),
		albumAddedDaysAgo(2, recentAlbum, 3),
		albumAddedDaysAgo(3, newestAlbum, 1),
		albumAddedDaysAgo(4, middleAlbum, 2),
	)
	_, err := rig.f.svc.PatchSearchSettings(t.Context(), SearchSettingsPatch{ScheduleMaxSearches: new(2)})
	require.NoError(t, err)
	rig.f.drainWake()
	require.NoError(t, rig.f.store.UpsertSearchHistory(t.Context(), rig.f.instanceID, fmt.Sprintf("%040x", 3), time.Now().Add(-48*time.Hour).UTC()))

	first := rig.finishedRun(t, rig.startScheduled(t).ID)
	require.Equal(t, 3, first.TotalTorrents, "the age window leaves out the aged album")
	require.Equal(t, []string{middleAlbum, recentAlbum}, rig.searchedNames(t, first), "never searched, newest first, before the repeat")
	require.Equal(t, 1, first.WaitingTorrents)
	require.NotNil(t, first.Message)
	require.Equal(t, "Stopped at the limit of 2 searches. 1 torrent waits for the next run.", *first.Message)

	second := rig.finishedRun(t, rig.startScheduled(t).ID)
	require.Equal(t, []string{newestAlbum}, rig.searchedNames(t, second), "the next run searches what waited")
	require.Zero(t, second.WaitingTorrents)
	require.Nil(t, second.Message)
	require.Len(t, requestsOf(site.seen(), "browse"), 3)
	require.Empty(t, rig.f.notifier.Events(), "a scheduled run with nothing added stays silent")
}

func TestLibraryScan_CanceledRunReportsItsProgressAndHandsOverToTheSchedule(t *testing.T) {
	arrived, release := make(chan struct{}), make(chan struct{})
	var browses atomic.Int32
	site := newCooldownSite(func(req siteRequest, w http.ResponseWriter) {
		if req.action == "browse" && browses.Add(1) == 2 {
			close(arrived)
			<-release
		}
		answerNoMatch(req, w)
	})
	rig := newLibraryRunRig(t, "library-run-cancel", site,
		albumAddedDaysAgo(1, agedAlbum, 1),
		albumAddedDaysAgo(2, recentAlbum, 2),
		albumAddedDaysAgo(3, newestAlbum, 3),
	)
	rig.f.stopRunAtCleanup(t)
	t.Cleanup(func() {
		select {
		case <-release:
		default:
			close(release)
		}
	})
	ctx := t.Context()
	_, err := rig.f.svc.PatchSearchSettings(ctx, SearchSettingsPatch{ScheduleEnabled: new(true)})
	require.NoError(t, err)
	rig.f.drainWake()

	started := rig.startManual(t)
	select {
	case <-arrived:
	case <-time.After(10 * time.Second):
		t.Fatal("the second album was not searched")
	}
	status, err := rig.f.svc.GetSearchRunStatus(ctx)
	require.NoError(t, err)
	require.True(t, status.Running)
	require.Equal(t, started.ID, status.Run.ID)
	require.Equal(t, rig.f.instanceID, status.Run.InstanceID)
	require.Equal(t, 3, status.Run.TotalTorrents)
	require.Equal(t, 2, status.Run.Processed)
	require.Equal(t, 1, status.Run.TorrentsSkipped)
	require.NotNil(t, status.CurrentTorrent)
	require.Equal(t, fmt.Sprintf("%040x", 2), status.CurrentTorrent.TorrentHash)
	require.Equal(t, recentAlbum, status.CurrentTorrent.TorrentName)

	_, err = rig.f.svc.StartSearchRun(ctx, SearchRunOptions{InstanceID: rig.f.instanceID, SitePick: models.SitePick{GazelleSites: []string{opsHost}}})
	require.ErrorIs(t, err, ErrSearchRunActive)
	require.Equal(t, libraryScheduleBusyDelay, rig.f.svc.libraryScheduleTick(ctx), "a due schedule waits for the manual run")

	rig.f.svc.CancelSearchRun()
	close(release)
	canceled := rig.finishedRun(t, started.ID)
	require.Equal(t, models.CrossSeedSearchRunStatusCanceled, canceled.Status)
	require.NotNil(t, canceled.ErrorMessage)
	require.Equal(t, "search run canceled", *canceled.ErrorMessage)
	require.NotNil(t, canceled.CompletedAt)
	require.EqualValues(t, 2, browses.Load(), "no album is searched after the cancel")
	require.Equal(t, 1, rig.f.events(notifications.EventCrossSeedSearchFailed))
	status, err = rig.f.svc.GetSearchRunStatus(ctx)
	require.NoError(t, err)
	require.False(t, status.Running)
	require.Nil(t, status.CurrentTorrent)

	require.Greater(t, rig.f.svc.libraryScheduleTick(ctx), libraryScheduleRetryDelay, "the due schedule starts after the manual run")
	rig.f.waitRunEnd(t)
	scheduled := rig.f.runs(t)[0]
	require.Equal(t, models.CrossSeedSearchRunKindScheduled, scheduled.Kind)
	require.Equal(t, []string{recentAlbum, newestAlbum}, rig.searchedNames(t, scheduled), "the canceled album started no Cooldown")
}

func TestLibraryScan_TorznabRunWaitsItsIntervalAfterASearch(t *testing.T) {
	feed := newTorznabLog(t)
	f := newScheduleFixture(t, "library-run-torznab-pace", feed.server.URL,
		movieAddedDaysAgo(1, "Azure.Compass.2024.1080p.WEB-DL.H.264-KIRI", 2),
		movieAddedDaysAgo(2, "Brass.Lantern.2023.1080p.WEB-DL.H.264-KIRI", 1),
	)
	f.stopRunAtCleanup(t)
	ctx := t.Context()
	run, err := f.svc.StartSearchRun(ctx, SearchRunOptions{InstanceID: f.instanceID})
	require.NoError(t, err)

	var status *SearchRunStatus
	require.Eventually(t, func() bool {
		status, err = f.svc.GetSearchRunStatus(ctx)
		return err == nil && status.NextRunAt != nil
	}, 10*time.Second, 10*time.Millisecond)
	const interval = minSearchIntervalSecondsTorznab * time.Second
	require.WithinRange(t, *status.NextRunAt, run.StartedAt.Add(interval), time.Now().Add(interval))
	require.Equal(t, minSearchIntervalSecondsTorznab, status.EffectiveIntervalSeconds)
	require.Equal(t, 1, status.Run.Processed)
	require.Equal(t, 2, status.Run.TotalTorrents)

	f.svc.CancelSearchRun()
	f.waitRunEnd(t)
	require.Equal(t, []string{"Azure"}, feed.searched())
	stored, err := f.store.GetSearchRun(ctx, run.ID)
	require.NoError(t, err)
	require.Equal(t, models.CrossSeedSearchRunStatusCanceled, stored.Status)
}

func TestLibraryScan_ScheduledRunSearchesASeasonGroupOncePerCooldown(t *testing.T) {
	feed := newTorznabLog(t)
	episodes := make([]qbt.Torrent, 0, 3)
	for n := range 3 {
		episodes = append(episodes, movieAddedDaysAgo(n+1, fmt.Sprintf("Azure.Compass.S01E%02d.1080p.WEB.H264-KIRI", n+1), 1))
	}
	f := newScheduleFixture(t, "library-run-season-group", feed.server.URL, episodes...)
	f.svc.jackettService = newJackettServiceWithIndexers([]*models.TorznabIndexer{{
		ID: 1, Name: "TV Indexer", Enabled: true, BaseURL: feed.server.URL, Backend: models.TorznabBackendNative, TimeoutSeconds: 5,
		Capabilities: []string{"search", "tv-search", "tv-search-q", "tv-search-season"},
		Categories:   []models.TorznabIndexerCategory{{IndexerID: 1, CategoryID: 5000, CategoryName: "TV"}},
	}})
	ctx := t.Context()
	_, err := f.store.UpsertSettings(ctx, &models.CrossSeedAutomationSettings{SeasonPackAutomationEnabled: true})
	require.NoError(t, err)
	_, err = f.svc.PatchSearchSettings(ctx, SearchSettingsPatch{InstanceIDSet: true, InstanceID: &f.instanceID, SkipIndividualEpisodes: new(true), ScheduleMaxSearches: new(1)})
	require.NoError(t, err)
	f.drainWake()

	runNow := func() *models.CrossSeedSearchRun {
		started, err := f.svc.RunScheduledSearchNow(ctx)
		require.NoError(t, err)
		f.waitRunEnd(t)
		run, err := f.store.GetSearchRun(ctx, started.ID)
		require.NoError(t, err)
		return run
	}
	var first *models.CrossSeedSearchRun
	logbudget.AssertSilent(t, func() { first = runNow() }, "failed to update")
	require.Equal(t, 1, first.TotalTorrents, "three episodes make one Search candidate")
	require.Equal(t, 1, first.Processed)
	require.Len(t, feed.searched(), 1)
	page, err := f.svc.SearchRunResults(ctx, first.ID, runhistory.Query{})
	require.NoError(t, err)
	require.Len(t, page.Results, 1)
	require.Equal(t, "Azure Compass S01", page.Results[0].TorrentName)

	second := runNow()
	require.Zero(t, second.TotalTorrents, "the season group waits for its Cooldown")
	require.Empty(t, feed.searched())
}
