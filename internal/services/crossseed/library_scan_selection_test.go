// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"fmt"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/notifications"
	"github.com/autobrr/qui/internal/services/systemnotice"
)

func (f *scheduleFixture) save(t *testing.T, patch SearchSettingsPatch) *models.CrossSeedSearchSettings {
	t.Helper()
	saved, err := f.svc.PatchSearchSettings(t.Context(), patch)
	require.NoError(t, err)
	f.drainWake()
	return saved
}

func (f *scheduleFixture) lastStart(t *testing.T) time.Time {
	t.Helper()
	last, _, err := f.store.LastScheduledSearchRun(t.Context())
	require.NoError(t, err)
	return last
}

func (f *scheduleFixture) failedTick(t *testing.T) time.Duration {
	t.Helper()
	wait := f.svc.libraryScheduleTick(t.Context())
	f.activity.mu.Lock()
	defer f.activity.mu.Unlock()
	f.activity.runStartsAndEnds = 0
	return wait
}

func (f *scheduleFixture) requireBlockedTick(t *testing.T, reason string) {
	t.Helper()
	before := f.runs(t)
	wait := f.failedTick(t)
	require.Equal(t, libraryScheduleRetryDelay, wait)
	require.Equal(t, before, f.runs(t))
	notices := f.notices.List()
	require.Len(t, notices, 1)
	require.Equal(t, systemnotice.LibraryScanScheduleBlocked, notices[0].Kind)
	require.Equal(t, reason, notices[0].Reason)
}

func TestLibraryScanSelection_TheScheduleSearchesTheSavedInstancesWithinOneBudget(t *testing.T) {
	rig := newSourcesRig(t, newCooldownSite(answerNoMatch), "Movies", "TV", "Later")
	for n := range 3 {
		for _, library := range rig.libraries {
			library.add(fmt.Sprintf("%s%d", library.name, n+1), time.Duration(n+1)*time.Hour)
		}
	}
	const interval = 6 * time.Hour
	saved := rig.save(t, SearchSettingsPatch{
		InstanceIDs: new(rig.selection()[:2]), SitePick: &rig.settings.SitePick,
		ScheduleEnabled: new(true), ScheduleIntervalHours: new(6), ScheduleMaxSearches: new(3),
	})
	require.Nil(t, saved.InstanceID, "no instance stands for the others")

	require.Equal(t, interval, rig.svc.libraryScheduleTick(t.Context()))
	rig.waitRunEnd(t)
	require.Equal(t, []string{"Movies1", "TV1", "Movies2"}, rig.takeSearched(), "one budget, and the instance that nobody selected is left out")

	rig.restart(t)
	require.Greater(t, rig.svc.libraryScheduleTick(t.Context()), interval-time.Minute, "a restart grants no second run in the interval")
	require.Empty(t, rig.takeSearched())
	require.Len(t, rig.runs(t), 1)

	rig.setLastStart(t, 7*time.Hour)
	require.Equal(t, interval, rig.svc.libraryScheduleTick(t.Context()))
	rig.waitRunEnd(t)
	require.Equal(t, []string{"TV2", "Movies3", "TV3"}, rig.takeSearched(), "the next run goes on with the instance whose turn it is")

	rig.setLastStart(t, time.Hour)
	started := rig.lastStart(t)
	run, err := rig.svc.RunScheduledSearchNow(t.Context())
	require.NoError(t, err)
	require.Equal(t, rig.selection()[:2], run.InstanceIDs)
	require.Equal(t, 3, run.SearchLimit)
	ended := rig.finish(t, run.ID)
	require.Equal(t, models.CrossSeedSearchRunStatusSuccess, ended.Status, "instances with nothing due complete")
	require.Equal(t, models.SearchSourceNothingDue, ended.Sources[1].State)
	require.True(t, rig.lastStart(t).After(started), "Run schedule now restarts the clock")
}

func TestLibraryScanSelection_OneSetOfFiltersAppliesToEachInstance(t *testing.T) {
	rig := newSourcesRig(t, newCooldownSite(answerNoMatch), "Movies", "TV", "Music")
	for _, library := range rig.libraries {
		for n, tags := range []string{"keep", "keep, skip", "", "keep"} {
			library.add(fmt.Sprintf("%s%d", library.name, n+1), time.Duration(n+1)*time.Hour)
			library.sync.torrents[n].Tags = tags
			library.sync.torrents[n].Category = "scan"
		}
		library.sync.torrents[3].Category = "scan-later"
	}
	for n := range rig.libraries[2].sync.torrents {
		rig.libraries[2].sync.torrents[n].Tags = "skip"
	}
	rig.save(t, SearchSettingsPatch{
		InstanceIDs: new(rig.selection()), SitePick: &rig.settings.SitePick, ScheduleEnabled: new(true),
		Categories: &[]string{"scan", "scan-later"}, ExcludeCategories: &[]string{"scan-later"}, Tags: &[]string{"keep"}, ExcludeTags: &[]string{"skip"},
	})
	run, err := rig.svc.RunScheduledSearchNow(t.Context())
	require.NoError(t, err)
	ended := rig.finish(t, run.ID)
	require.Equal(t, []string{"Movies1", "TV1"}, rig.takeSearched(), "an exclusion wins in each instance")
	require.Equal(t, models.SearchSourceNoMatches, ended.Sources[2].State)
	require.Equal(t, models.CrossSeedSearchRunStatusSuccess, ended.Status)
}

func TestLibraryScanSelection_OnlyTheCallerChangesTheSelection(t *testing.T) {
	rig := newSourcesRig(t, newCooldownSite(answerNoMatch), "Movies", "TV", "Music")
	movies, tv, music := rig.libraries[0].instanceID, rig.libraries[1].instanceID, rig.libraries[2].instanceID
	instances := rig.svc.instanceStore.(*models.InstanceStore)
	const unknown = 999
	for _, tt := range []struct {
		name    string
		saved   []int
		patch   SearchSettingsPatch
		want    []int
		refused string
	}{
		{name: "another field", saved: []int{movies, tv}, patch: SearchSettingsPatch{CooldownMinutes: new(900)}, want: []int{movies, tv}},
		{name: "one instance of an older client", saved: []int{movies, tv}, patch: SearchSettingsPatch{InstanceIDSet: true, InstanceID: &movies}, want: []int{movies}},
		{name: "an older client sends its answer back", saved: []int{movies, tv}, patch: SearchSettingsPatch{InstanceIDSet: true, CooldownMinutes: new(900)}, want: []int{movies, tv}},
		{name: "an older client changes one field of the answer", saved: []int{movies}, patch: SearchSettingsPatch{InstanceIDSet: true, InstanceID: &tv, InstanceIDs: &[]int{movies}}, want: []int{tv}},
		{name: "a list beside the old instance", saved: []int{movies}, patch: SearchSettingsPatch{InstanceIDSet: true, InstanceID: &movies, InstanceIDs: &[]int{tv, movies, tv}}, want: []int{movies, tv}},
		{name: "no instance of an older client", saved: []int{movies}, patch: SearchSettingsPatch{InstanceIDSet: true}, want: []int{}},
		{name: "an empty list", saved: []int{movies, tv}, patch: SearchSettingsPatch{InstanceIDs: &[]int{}}, want: []int{}},
		{name: "two different selections", saved: []int{movies}, patch: SearchSettingsPatch{InstanceIDSet: true, InstanceID: &tv, InstanceIDs: &[]int{tv, music}}, refused: "select different instances"},
		{name: "an unknown instance", saved: []int{movies}, patch: SearchSettingsPatch{InstanceIDs: &[]int{movies, unknown}}, refused: "instance 999 not found"},
		{name: "a schedule without an instance", patch: SearchSettingsPatch{ScheduleEnabled: new(true)}, refused: "select at least one instance"},
		{name: "a schedule and its instances", patch: SearchSettingsPatch{ScheduleEnabled: new(true), InstanceIDs: &[]int{tv}}, want: []int{tv}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			rig.save(t, SearchSettingsPatch{InstanceIDs: &tt.saved, ScheduleEnabled: new(false)})
			want := tt.want
			answer, err := rig.svc.PatchSearchSettings(t.Context(), tt.patch)
			if tt.refused != "" {
				require.ErrorIs(t, err, ErrInvalidRequest)
				require.ErrorContains(t, err, tt.refused)
				want = append([]int{}, tt.saved...)
			} else {
				require.NoError(t, err)
				require.Equal(t, want, answer.InstanceIDs)
			}
			read, err := rig.svc.GetSearchSettings(t.Context())
			require.NoError(t, err)
			require.Equal(t, want, read.InstanceIDs)
			if len(want) == 1 {
				require.Equal(t, want[0], *read.InstanceID)
			} else {
				require.Nil(t, read.InstanceID)
			}
		})
	}

	rig.save(t, SearchSettingsPatch{InstanceIDs: &[]int{movies, tv, music}, ScheduleEnabled: new(true)})
	_, err := instances.SetActiveState(t.Context(), tv, false)
	require.NoError(t, err)
	require.NoError(t, instances.Delete(t.Context(), music))
	_, err = instances.Create(t.Context(), "New", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	read, err := rig.svc.GetSearchSettings(t.Context())
	require.NoError(t, err)
	require.Equal(t, []int{movies, tv}, read.InstanceIDs, "a disabled instance stays, a deleted one leaves, and a new one is not added")
	require.True(t, read.ScheduleEnabled)

	require.Equal(t, []int{movies}, rig.save(t, SearchSettingsPatch{InstanceIDs: &[]int{movies}}).InstanceIDs, "a disabled instance can be removed")
	require.Empty(t, rig.save(t, SearchSettingsPatch{InstanceIDs: &[]int{}}).InstanceIDs)
	rig.requireBlockedTick(t, scheduleBlockedInstanceMissing)
}

func TestLibraryScanSelection_TheScheduleSaysWhyNoInstanceCanStart(t *testing.T) {
	r := newClientsRig(t, "Movies", "TV", "Seeds")
	r.route("Movies", "Seeds")
	r.hold("Movies", "Movie1")
	r.hold("TV", "Show1")
	r.save(t, SearchSettingsPatch{
		InstanceIDs: new(r.selection("Movies", "TV")), SitePick: &r.settings.SitePick,
		ScheduleEnabled: new(true), ScheduleIntervalHours: new(6),
	})
	r.setLastStart(t, 7*time.Hour)
	before := r.lastStart(t)
	blocked := func(reason string) {
		t.Helper()
		r.svc.librarySettingsSaved()
		r.drainWake()
		r.requireBlockedTick(t, reason)
		require.Greater(t, r.svc.libraryScheduleTick(t.Context()), libraryScheduleRetryDelay-time.Minute, "the next try waits for its hour")
		require.Empty(t, r.site.searched)
		require.Equal(t, before, r.lastStart(t), "the clock waits for a run that starts")
		require.Empty(t, r.notifier.Events(), "a run that did not start did not fail")
	}

	r.down("Seeds")
	r.down("TV")
	blocked(scheduleBlockedInstancesUnavailable)
	require.Contains(t, r.notices.List()[0].Cause, "Movies was not searched because Seeds is unavailable")

	r.turnOff("Movies")
	r.turnOff("TV")
	asked := r.clients["Movies"].requests.Load()
	blocked(scheduleBlockedInstancesDisabled)
	r.save(t, SearchSettingsPatch{InstanceIDs: new(r.selection("Movies"))})
	blocked(scheduleBlockedInstancesDisabled)
	require.Contains(t, r.notices.List()[0].Cause, "Movies is turned off in qui")
	require.Equal(t, asked, r.clients["Movies"].requests.Load(), "a disabled instance is not asked")
	_, err := r.svc.StartSearchRun(t.Context(), SearchRunOptions{InstanceIDs: r.selection("Movies"), SitePick: r.settings.SitePick})
	require.ErrorIs(t, err, ErrInvalidRequest)
	require.Empty(t, r.runs(t))

	_, err = r.stores.SetActiveState(t.Context(), r.clients["TV"].id, true)
	require.NoError(t, err)
	r.up("TV")
	r.save(t, SearchSettingsPatch{InstanceIDs: new(r.selection("Movies", "TV"))})
	require.Equal(t, 6*time.Hour, r.svc.libraryScheduleTick(t.Context()), "one instance is enough, and the next run waits for the normal interval")
	r.waitRunEnd(t)
	require.Equal(t, []string{"Show1"}, r.site.searched)
	require.Empty(t, r.notices.List())
	runs := r.runs(t)
	require.Len(t, runs, 1)
	require.Equal(t, models.CrossSeedSearchRunStatusSuccess, runs[0].Status, "a disabled instance is no outage")
	events := r.notifier.Events()
	require.Len(t, events, 1)
	require.Equal(t, notifications.EventCrossSeedSearchSucceeded, events[0].Type)
	require.Zero(t, events[0].InstanceID)
	require.Equal(t, "Movies, TV", events[0].InstanceName, "no single instance signs for the run")

	_, err = r.stores.SetActiveState(t.Context(), r.clients["Movies"].id, true)
	require.NoError(t, err)
	r.hold("TV", "Show2")
	r.setLastStart(t, 7*time.Hour)
	require.Equal(t, 6*time.Hour, r.svc.libraryScheduleTick(t.Context()))
	r.waitRunEnd(t)
	require.Equal(t, []string{"Show1", "Show2"}, r.site.searched)
	run := r.runs(t)[0]
	require.Equal(t, models.CrossSeedSearchRunStatusPartial, run.Status)
	require.Equal(t, models.SearchSourceUnavailable, run.Sources[0].State)
	require.Greater(t, r.svc.libraryScheduleTick(t.Context()), 6*time.Hour-time.Minute, "a partial run waits for the normal interval, not for the hourly retry")
	require.Len(t, r.runs(t), 2)
	require.Empty(t, r.notices.List())
}

func TestLibraryScanSelection_AnOutageOfTheOnlyInstanceBlocksTheSchedule(t *testing.T) {
	for _, tt := range []struct {
		name, down, cause string
		on                bool
	}{
		{name: "the instance", down: "Movies", cause: "Movies was not searched: ", on: true},
		{name: "its Cross-seed instance", down: "Seeds", cause: "Movies was not searched because Seeds is unavailable: ", on: true},
		{name: "the instance, feature off", down: "Movies"},
		{name: "its Cross-seed instance, feature off", down: "Seeds"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := newClientsRig(t, "Movies", "Seeds")
			r.route("Movies", "Seeds")
			r.hold("Movies", "Movie1")
			if !tt.on {
				r.start()
				r.stopRunAtEnd(t)
			}
			r.save(t, SearchSettingsPatch{
				InstanceIDSet: true, InstanceID: &r.clients["Movies"].id, SitePick: &r.settings.SitePick,
				ScheduleEnabled: new(true), ScheduleIntervalHours: new(6),
			})
			r.setLastStart(t, 7*time.Hour)
			before := r.lastStart(t)
			r.down(tt.down)

			if tt.on {
				r.requireBlockedTick(t, scheduleBlockedInstancesUnavailable)
				require.Contains(t, r.notices.List()[0].Cause, tt.cause)
				require.Empty(t, r.notifier.Events())
			} else {
				require.Equal(t, libraryScheduleRetryDelay, r.failedTick(t))
				require.Empty(t, r.notices.List())
				require.Equal(t, 1, r.events(notifications.EventCrossSeedSearchFailed))
			}
			require.Greater(t, r.svc.libraryScheduleTick(t.Context()), libraryScheduleRetryDelay-time.Minute, "the next try waits for its hour")
			require.Empty(t, r.runs(t))
			require.Equal(t, before, r.lastStart(t))

			r.up(tt.down)
			r.svc.librarySettingsSaved()
			r.drainWake()
			require.Equal(t, 6*time.Hour, r.svc.libraryScheduleTick(t.Context()))
			require.Empty(t, r.notices.List())
			r.waitRunEnd(t)
			require.Equal(t, []string{"Movie1"}, r.site.searched)
			require.True(t, r.lastStart(t).After(before))
		})
	}
}

func TestLibraryScanSelection_OnlyAnOutageBlocksTheScheduleOfOneInstance(t *testing.T) {
	r := newClientsRig(t, "Movies")
	r.save(t, SearchSettingsPatch{InstanceIDs: new(r.selection("Movies")), SitePick: &r.settings.SitePick})
	scheduled, err := r.svc.GetSearchSettings(t.Context())
	require.NoError(t, err)
	ctx, cancel := context.WithCancel(t.Context())
	r.failOnce("Movies", cancel)
	_, err = r.svc.startScheduledSearchRun(ctx, scheduled)
	require.Error(t, err)
	require.Error(t, ctx.Err())
	require.Empty(t, scheduleBlockedReason(err), "a stopped start is no outage")

	r.sync.lookup = func() error { return fmt.Errorf("%w: database is locked", qbittorrent.ErrLoadInstance) }
	_, err = r.svc.startScheduledSearchRun(t.Context(), scheduled)
	require.ErrorContains(t, err, "database is locked")
	require.Empty(t, scheduleBlockedReason(err), "a database error is no outage")
	require.Empty(t, r.runs(t))
}

func TestLibraryScanSelection_AManualStartUsesItsOwnAddSettings(t *testing.T) {
	for _, skip := range []bool{true, false} {
		t.Run(fmt.Sprintf("skip auto-resume %t", skip), func(t *testing.T) {
			r := newClientsRig(t, "Movies", "TV")
			r.hold("Movies", "Movie1")
			r.hold("TV", "Show1")
			_, err := r.store.UpsertSettings(t.Context(), &models.CrossSeedAutomationSettings{
				GazelleEnabled: true, OrpheusAPIKey: "ops-key", SeededSearchTags: []string{"saved"}, SkipAutoResumeSeededSearch: !skip,
			})
			require.NoError(t, err)
			started := r.save(t, SearchSettingsPatch{InstanceIDs: new(r.selection("TV")), SitePick: &r.settings.SitePick, ScheduleMaxSearches: new(1)})
			before, err := r.svc.GetAutomationSettings(t.Context())
			require.NoError(t, err)

			run, err := r.svc.StartSearchRun(t.Context(), SearchRunOptions{
				InstanceIDs: r.selection("TV", "Movies"), SitePick: r.settings.SitePick,
				SeededSearchTags: &[]string{"trial"}, SkipAutoResumeSeededSearch: &skip,
			})
			require.NoError(t, err)
			r.waitRunEnd(t)

			run, err = r.store.GetSearchRun(t.Context(), run.ID)
			require.NoError(t, err)
			require.Equal(t, 2, run.CrossSeedsAdded, "a manual run has no search limit")
			for name, label := range map[string]string{"Movies": "Movie1", "TV": "Show1"} {
				hash := r.site.offers[label].hash
				require.Equal(t, []string{"trial"}, r.clients[name].AddedTags(hash))
			}
			require.Len(t, r.svc.settler.queue, map[bool]int{true: 0, false: 2}[skip], "the additions that wait for their resume")
			after, err := r.svc.GetAutomationSettings(t.Context())
			require.NoError(t, err)
			require.Equal(t, before, after)
			read, err := r.svc.GetSearchSettings(t.Context())
			require.NoError(t, err)
			require.Equal(t, started, read)
			require.True(t, r.lastStart(t).IsZero(), "a manual run leaves the clock of the schedule alone")
		})
	}
}

func TestLibraryScanSelection_ADueScheduleWaitsForTheManualRun(t *testing.T) {
	arrived, release := make(chan struct{}), make(chan struct{})
	reached := sync.OnceFunc(func() { close(arrived) })
	rig := newSourcesRig(t, newCooldownSite(func(req siteRequest, w http.ResponseWriter) {
		reached()
		<-release
		answerNoMatch(req, w)
	}), "Movies", "TV")
	rig.libraries[0].add("Movie1", time.Hour)
	rig.libraries[1].add("Show1", time.Hour)
	rig.save(t, SearchSettingsPatch{InstanceIDs: new(rig.selection()), SitePick: &rig.settings.SitePick, ScheduleEnabled: new(true)})
	manual, err := rig.svc.StartSearchRun(t.Context(), rig.manualOptions())
	require.NoError(t, err)
	<-arrived

	require.Equal(t, libraryScheduleBusyDelay, rig.svc.libraryScheduleTick(t.Context()))
	_, err = rig.svc.RunScheduledSearchNow(t.Context())
	require.ErrorIs(t, err, ErrSearchRunActive)
	require.Len(t, rig.runs(t), 1)
	require.True(t, rig.lastStart(t).IsZero())
	require.Empty(t, rig.notices.List())

	loopCtx, stopLoop := context.WithCancel(t.Context())
	loopDone := make(chan struct{})
	rig.svc.scheduleWake <- struct{}{}
	go func() {
		rig.svc.libraryScheduleLoop(loopCtx)
		close(loopDone)
	}()
	rig.svc.CancelSearchRun()
	close(release)
	deadline := time.After(runEndLimit)
	for len(rig.runs(t)) < 2 {
		rig.activity.mu.Lock()
		published := rig.activity.published
		rig.activity.mu.Unlock()
		if len(rig.runs(t)) >= 2 {
			break
		}
		select {
		case <-published:
		case <-deadline:
			t.Fatal("the due schedule did not start")
		}
	}
	stopLoop()
	<-loopDone
	rig.waitRunPublished(t, deadline)
	runs := rig.runs(t)
	require.Equal(t, manual.ID, runs[1].ID)
	require.Equal(t, models.CrossSeedSearchRunStatusCanceled, runs[1].Status)
	require.Equal(t, models.CrossSeedSearchRunKindScheduled, runs[0].Kind)
	require.Len(t, runs[0].Sources, 2)
}

func TestLibraryScanSelection_NothingReadsTheSelectionWhileTheFeatureIsOff(t *testing.T) {
	r := newClientsRig(t, "Movies", "TV")
	r.hold("Movies", "Movie1")
	r.hold("TV", "Show1")
	selection := r.selection("Movies", "TV")
	r.save(t, SearchSettingsPatch{InstanceIDs: &selection, SitePick: &r.settings.SitePick, ScheduleEnabled: new(true)})
	asked := func() int32 { return r.clients["Movies"].requests.Load() + r.clients["TV"].requests.Load() }
	before := asked()

	r.start()
	r.stopRunAtEnd(t)
	saved := r.save(t, SearchSettingsPatch{CooldownMinutes: new(900)})
	require.Nil(t, saved.InstanceIDs)
	require.Nil(t, saved.InstanceID, "qui does not pick one of the saved instances")
	r.requireBlockedTick(t, scheduleBlockedInstanceMissing)
	require.Equal(t, before, asked(), "no client is asked")

	r.start(string(experimental.MultiInstanceLibraryScan))
	r.stopRunAtEnd(t)
	read, err := r.svc.GetSearchSettings(t.Context())
	require.NoError(t, err)
	require.Equal(t, selection, read.InstanceIDs, "the selection stays for the time that the feature is on")
	require.Equal(t, 24*time.Hour, r.svc.libraryScheduleTick(t.Context()))
	r.waitRunEnd(t)
	require.Greater(t, asked(), before)
	require.ElementsMatch(t, []string{"Movie1", "Show1"}, r.site.searched)
}
