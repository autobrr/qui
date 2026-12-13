// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package runhistory_test

import (
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/activity"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/runhistory"
)

func TestLibraryRechecksSQLite(t *testing.T) {
	checkLibraryRechecks(t, newSQLiteRig(t))
}

func TestLibraryRechecksPostgresIntegration(t *testing.T) {
	checkLibraryRechecks(t, newPostgresRig(t))
}

func checkLibraryRechecks(t *testing.T, rig *historyRig) {
	t.Helper()
	rig.instance(1)
	id := rig.libraryRun(1, time.Now())
	recorder := rig.history.Record(runhistory.Library, id)
	first, second, third, lost := new(runhistory.Recheck), new(runhistory.Recheck), new(runhistory.Recheck), new(runhistory.Recheck)
	copyOfSource := func(check *runhistory.Recheck) runhistory.Result {
		return runhistory.Result{Reason: runresult.AddedHardlink, TorrentHash: "abcdef0123456789abcdef0123456789abcdef01", Recheck: check}
	}
	first.Finish(t.Context(), runhistory.Seeding, 0)
	recorder.Add(t.Context(), copyOfSource(first), copyOfSource(second), copyOfSource(third), copyOfSource(lost), copyOfSource(nil))
	second.Finish(t.Context(), runhistory.OverBudget, 32768)
	recorder.Close(t.Context())

	before, err := rig.history.Results(t.Context(), runhistory.Library, id, true, runhistory.Query{})
	require.NoError(t, err)
	require.Len(t, before.Results, 5)
	require.Equal(t, runhistory.Seeding, before.Results[0].Recheck)
	require.Equal(t, runhistory.OverBudget, before.Results[1].Recheck)
	require.Equal(t, int64(32768), before.Results[1].MissingBytes)
	require.Equal(t, runhistory.Rechecking, before.Results[2].Recheck)
	require.Empty(t, before.Results[4].Recheck)

	third.Finish(t.Context(), runhistory.ContentMismatch, 4096)
	third.Finish(t.Context(), runhistory.Seeding, 0)
	require.NoError(t, rig.history.InterruptRechecks(t.Context()))
	lost.Finish(t.Context(), runhistory.Seeding, 0)
	after, err := rig.history.Results(t.Context(), runhistory.Library, id, true, runhistory.Query{UpTo: before.UpTo, Class: runresult.ClassAdded})
	require.NoError(t, err)
	require.Equal(t, before.ClassCounts, after.ClassCounts)
	require.Equal(t, before.ReasonCounts, after.ReasonCounts)
	require.Equal(t, 5, after.Total)
	require.Zero(t, after.NewResults)
	require.Equal(t, runhistory.ContentMismatch, after.Results[2].Recheck)
	require.Equal(t, int64(4096), after.Results[2].MissingBytes)
	require.Equal(t, runhistory.RecheckUnavailable, after.Results[3].Recheck)
	counts, err := rig.history.RunCounts(t.Context(), runhistory.Library, []int64{id})
	require.NoError(t, err)
	require.Equal(t, map[string]int{"seeding": 1, "over_budget": 1, "mismatch": 1, "unavailable": 1}, counts[id].Rechecks)
}

func TestConcurrentLibraryRechecksKeepTheRightResult(t *testing.T) {
	rig := newSQLiteRig(t)
	rig.instance(1)
	id := rig.libraryRun(1, time.Now())
	recorder := rig.history.Record(runhistory.Library, id)
	var group sync.WaitGroup
	for i := range 128 {
		check := new(runhistory.Recheck)
		group.Go(func() { check.Finish(t.Context(), runhistory.Incomplete, int64(i+1)) })
		recorder.Add(t.Context(), runhistory.Result{Reason: runresult.AddedHardlink, Recheck: check})
	}
	recorder.Close(t.Context())
	group.Wait()
	page, err := rig.history.Results(t.Context(), runhistory.Library, id, true, runhistory.Query{Limit: 128})
	require.NoError(t, err)
	require.Len(t, page.Results, 128)
	for _, line := range page.Results {
		require.Equal(t, runhistory.Incomplete, line.Recheck)
		require.Equal(t, line.Seq, line.MissingBytes)
	}
}

func TestLibraryRechecksRefreshTheClosedRun(t *testing.T) {
	rig := newSQLiteRig(t)
	rig.instance(1)
	id := rig.libraryRun(1, time.Now())
	hub := activity.NewHub()
	recorder := runhistory.New(rig.db, hub).Record(runhistory.Library, id)
	first, second := new(runhistory.Recheck), new(runhistory.Recheck)
	recorder.Add(t.Context(),
		runhistory.Result{Reason: runresult.AddedHardlink, Recheck: first},
		runhistory.Result{Reason: runresult.AddedHardlink, Recheck: second},
	)
	recorder.Close(t.Context())
	events, unsubscribe := hub.Subscribe()
	defer unsubscribe()
	first.Finish(t.Context(), runhistory.Seeding, 0)
	second.Finish(t.Context(), runhistory.Incomplete, 8192)
	select {
	case event := <-events:
		require.Equal(t, activity.KindRunResults, event.Kind)
		require.Equal(t, fmt.Sprintf("library:%d:recheck", id), event.ResourceID)
		page, err := rig.history.Results(t.Context(), runhistory.Library, id, true, runhistory.Query{})
		require.NoError(t, err)
		require.Len(t, page.Results, 2)
		require.Equal(t, runhistory.Seeding, page.Results[0].Recheck)
		require.Equal(t, runhistory.Incomplete, page.Results[1].Recheck)
	case <-time.After(10 * time.Second):
		t.Fatal("missing activity event for a completed recheck")
	}
}

func TestLibraryRecheckRetriesFailedSaveAfterClose(t *testing.T) {
	rig := newSQLiteRig(t)
	rig.instance(1)
	id := rig.libraryRun(1, time.Now())
	hub := activity.NewHub()
	recorder := runhistory.New(rig.db, hub).Record(runhistory.Library, id)
	check := new(runhistory.Recheck)
	recorder.Add(t.Context(), runhistory.Result{Reason: runresult.AddedHardlink, Recheck: check})
	recorder.Close(t.Context())
	events, unsubscribe := hub.Subscribe()
	defer unsubscribe()

	_, err := rig.db.ExecContext(t.Context(), `CREATE TRIGGER fail_recheck BEFORE UPDATE OF recheck ON run_results
		BEGIN SELECT RAISE(ABORT, 'writer unavailable'); END`)
	require.NoError(t, err)
	check.Finish(t.Context(), runhistory.ContentMismatch, 8192)
	_, err = rig.db.ExecContext(t.Context(), `DROP TRIGGER fail_recheck`)
	require.NoError(t, err)
	check.Finish(t.Context(), runhistory.Seeding, 0)

	select {
	case event := <-events:
		require.Equal(t, fmt.Sprintf("library:%d:recheck", id), event.ResourceID)
	case <-time.After(10 * time.Second):
		t.Fatal("missing refresh after the writer recovered")
	}
	page, err := rig.history.Results(t.Context(), runhistory.Library, id, true, runhistory.Query{})
	require.NoError(t, err)
	require.Len(t, page.Results, 1)
	require.Equal(t, runhistory.ContentMismatch, page.Results[0].Recheck)
	require.Equal(t, int64(8192), page.Results[0].MissingBytes)
}
