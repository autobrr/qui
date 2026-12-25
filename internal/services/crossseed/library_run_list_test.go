// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

type libraryRunListRig struct {
	svc        *Service
	store      *models.CrossSeedStore
	notifier   *recordingNotifier
	instanceID int
}

func newLibraryRunListRig(t *testing.T) *libraryRunListRig {
	t.Helper()
	db := testdb.NewMigratedSQLite(t, "library-run-list")
	store, err := models.NewCrossSeedStore(db, make([]byte, 32))
	require.NoError(t, err)
	instanceStore, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	instance, err := instanceStore.Create(t.Context(), "Test", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	notifier := &recordingNotifier{}
	svc := testService(t, Parts{Instances: instanceStore, CrossSeedStore: store, RunHistory: runhistory.New(db, nil), Notifier: notifier})
	return &libraryRunListRig{svc: svc, store: store, notifier: notifier, instanceID: instance.ID}
}

func (r *libraryRunListRig) finishedRun(t *testing.T, started time.Time, added int) int64 {
	t.Helper()
	completed := started.Add(time.Minute)
	run, err := r.store.CreateSearchRun(t.Context(), &models.CrossSeedSearchRun{
		InstanceID: r.instanceID,
		Kind:       models.CrossSeedSearchRunKindScheduled,
		Status:     models.CrossSeedSearchRunStatusRunning,
		StartedAt:  started,
	})
	require.NoError(t, err)
	run.Status, run.CompletedAt, run.CrossSeedsAdded, run.ResultsKept = models.CrossSeedSearchRunStatusSuccess, &completed, added, true
	require.NoError(t, r.store.UpdateSearchRun(t.Context(), run))
	return run.ID
}

func (r *libraryRunListRig) runningState(t *testing.T) *searchRunState {
	t.Helper()
	run, err := r.store.CreateSearchRun(t.Context(), &models.CrossSeedSearchRun{
		InstanceID: r.instanceID,
		Kind:       models.CrossSeedSearchRunKindManual,
		Status:     models.CrossSeedSearchRunStatusRunning,
		StartedAt:  time.Now().UTC(),
	})
	require.NoError(t, err)
	state := &searchRunState{run: run, history: r.svc.libraryRunHistory(run), opts: SearchRunOptions{InstanceID: r.instanceID}}
	t.Cleanup(func() { state.history.Close(context.Background()) })
	r.svc.searchMu.Lock()
	r.svc.searchState = state
	r.svc.searchMu.Unlock()
	return state
}

func libraryResult(name string, reason runresult.Reason) models.CrossSeedSearchResult {
	result := models.CrossSeedSearchResult{TorrentHash: "abcdef0123456789abcdef0123456789abcdef01", TorrentName: name, ProcessedAt: time.Now().UTC()}
	setSearchResultReason(&result, reason, "")
	return result
}

func TestLibraryRunListPagesTheRunsOfAnInstanceAndSumsTheLastSevenDays(t *testing.T) {
	r := newLibraryRunListRig(t)
	empty, err := r.svc.ListSearchRuns(t.Context(), r.instanceID, models.CrossSeedRunFilterAll, 10, 0)
	require.NoError(t, err)
	require.Empty(t, empty.Runs)
	require.Nil(t, empty.Summary.LastRun, "an instance with no run has no last run")
	require.False(t, empty.HasOlder)

	now := time.Now().UTC()
	r.finishedRun(t, now.Add(-9*24*time.Hour), 5)
	r.finishedRun(t, now.Add(-3*24*time.Hour), 0)
	r.finishedRun(t, now.Add(-2*24*time.Hour), 0)
	newest := r.finishedRun(t, now.Add(-24*time.Hour), 2)

	first, err := r.svc.ListSearchRuns(t.Context(), r.instanceID, models.CrossSeedRunFilterAll, 2, 0)
	require.NoError(t, err)
	require.Len(t, first.Runs, 2)
	require.True(t, first.HasOlder)
	require.NotNil(t, first.Summary.LastRun)
	require.Equal(t, newest, first.Summary.LastRun.ID)
	require.Same(t, first.Runs[0].CrossSeedSearchRun, first.Summary.LastRun.CrossSeedSearchRun, "the header and first row use the same snapshot")
	require.Equal(t, 2, first.Summary.Added7Days, "the run from 9 days ago is outside the 7 days")

	last, err := r.svc.ListSearchRuns(t.Context(), r.instanceID, models.CrossSeedRunFilterAll, 2, 2)
	require.NoError(t, err)
	require.Len(t, last.Runs, 2)
	require.Equal(t, newest, last.Summary.LastRun.ID, "the header stays on the newest run when paging back")
	require.False(t, last.HasOlder, "the second page holds the oldest run")

	failed, err := r.svc.ListSearchRuns(t.Context(), r.instanceID, models.CrossSeedRunFilterFailed, 10, 0)
	require.NoError(t, err)
	require.Empty(t, failed.Runs)
	require.Equal(t, newest, failed.Summary.LastRun.ID, "the header names the last run under every filter")
}

func TestALibraryRunCountsItsStrandedResultsAsFailedAndShowsOnlyItsAddsAsRecent(t *testing.T) {
	r := newLibraryRunListRig(t)
	state := r.runningState(t)
	r.svc.appendSearchResult(t.Context(), state, &searchSource{}, libraryResult("Quiet.Orchard.2019.1080p.WEB-DL.H.264-KIRI", runresult.SearchFailed))
	r.svc.appendSearchResult(t.Context(), state, &searchSource{}, libraryResult("Lantern.Bay.2022.1080p.WEB-DL.H.264-KIRI", runresult.AlignmentFailed))
	r.svc.appendSearchResult(t.Context(), state, &searchSource{}, libraryResult("Harbor.Lights.2021.1080p.WEB-DL.H.264-KIRI", runresult.Added))

	status, err := r.svc.GetSearchRunStatus(t.Context())
	require.NoError(t, err)
	require.Len(t, status.RecentResults, 1)
	require.Equal(t, "Harbor.Lights.2021.1080p.WEB-DL.H.264-KIRI", status.RecentResults[0].TorrentName)

	state.history.Close(t.Context())
	list, err := r.svc.ListSearchRuns(t.Context(), r.instanceID, models.CrossSeedRunFilterAll, 10, 0)
	require.NoError(t, err)
	require.Equal(t, 2, list.Summary.Failed7Days, "a stranded result counts as failed")
}

func TestTheNotificationOfALibraryRunSamplesItsTenNewestAdds(t *testing.T) {
	r := newLibraryRunListRig(t)
	state := r.runningState(t)
	names := make([]string, 12)
	for i := range names {
		names[i] = fmt.Sprintf("Harbor.Lights.S01E%02d.1080p.WEB-DL.H.264-KIRI", i+1)
		r.svc.appendSearchResult(t.Context(), state, &searchSource{}, libraryResult(names[i], runresult.Added))
	}
	state.run.Status, state.run.CrossSeedsAdded = models.CrossSeedSearchRunStatusSuccess, len(names)

	r.svc.notifySearchRun(t.Context(), state, false)

	events := r.notifier.Events()
	require.Len(t, events, 1)
	require.Equal(t, names[2:], events[0].CrossSeed.Samples)
}

func TestLibraryScanHistory_ARejectedKeyFailsOnlyTheSourcesThatAskedTheSite(t *testing.T) {
	for status, asked := range map[models.CrossSeedSearchRunStatus]int{models.CrossSeedSearchRunStatusSuccess: 0, models.CrossSeedSearchRunStatusFailed: 1} {
		t.Run(string(status), func(t *testing.T) {
			r := newClientsRig(t, "TV", "Music", "Archive")
			episode, tv := "Calm.Sea.S01E02.1080p.WEB-DL-KIRI", r.clients["TV"]
			tv.Add(qbtstub.Torrent{
				Hash: strings.Repeat("a", 40), Name: episode, SavePath: tv.savePath, Files: []string{episode + ".mkv"}, Sizes: []int64{1000},
				AddedOn: time.Now().Add(-time.Hour).Unix(), CompletionOn: time.Now().Add(-time.Hour).Unix(),
			})
			r.hold("Music", "Album1")
			r.hold("Archive", "Album2")
			r.site.rejectKey.Store(asked > 0)

			end := r.scan("TV", "Music", "Archive")

			require.Equal(t, status, end.run.Status)
			for name, want := range map[string]int{"TV": 0, "Music": asked, "Archive": asked} {
				require.Equal(t, models.SearchSourceCompleted, end.states()[name], name)
				list, err := r.svc.ListSearchRuns(t.Context(), r.clients[name].id, models.CrossSeedRunFilterFailed, 10, 0)
				require.NoError(t, err)
				require.Len(t, list.Runs, want, name)
				require.Equal(t, [2]int{want, want}, [2]int{list.FilterCounts.Failed, list.Summary.Failed7Days}, name)
			}
		})
	}
}
