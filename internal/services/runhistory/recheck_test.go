// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package runhistory_test

import (
	"context"
	"database/sql"
	"fmt"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/stretchr/testify/require"
	"golang.org/x/sync/errgroup"

	"github.com/autobrr/qui/internal/dbinterface"
	"github.com/autobrr/qui/internal/models/runresultstore"
	"github.com/autobrr/qui/internal/services/activity"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/testutil/logbudget"
)

func TestRunRechecksSQLite(t *testing.T) {
	checkRunRechecks(t, newSQLiteRig(t))
}

func TestRunRechecksPostgresIntegration(t *testing.T) {
	checkRunRechecks(t, newPostgresRig(t))
}

type appendBetweenReads struct {
	dbinterface.Querier
	reads        int
	appendCopies func()
}

func (db *appendBetweenReads) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	db.reads++
	if db.reads == 2 {
		db.appendCopies()
	}
	return db.Querier.QueryContext(ctx, query, args...)
}

func TestLibraryCountsShareSnapshotSQLite(t *testing.T) {
	checkLibraryCountsSnapshot(t, newSQLiteRig(t))
}

func TestLibraryCountsShareSnapshotPostgresIntegration(t *testing.T) {
	checkLibraryCountsSnapshot(t, newPostgresRig(t))
}

func checkLibraryCountsSnapshot(t *testing.T, rig *historyRig) {
	t.Helper()
	rig.instance(1)
	id := rig.libraryRun(1, time.Now())
	first := new(runhistory.Recheck)
	first.Finish(t.Context(), runhistory.Seeding, 0)
	rig.record(runhistory.Library, id, runhistory.Result{Reason: runresult.AddedHardlink, Recheck: first})
	store := runresultstore.New(rig.db)
	const writers = 8
	history := runhistory.New(&appendBetweenReads{Querier: rig.db, appendCopies: func() {
		start := make(chan struct{})
		var group errgroup.Group
		for i := range writers {
			group.Go(func() error {
				<-start
				return store.Append(t.Context(), runresultstore.KindLibrary, id, []runresultstore.Row{{
					Seq: int64(i + 2), Class: "added", Reason: "added_hardlink", Recheck: "checking", CreatedAt: time.Now(),
				}})
			})
		}
		close(start)
		require.NoError(t, group.Wait())
	}}, nil)
	for _, added := range []int{1, 1 + writers} {
		counts, err := history.RunCounts(t.Context(), runhistory.Library, []int64{id})
		require.NoError(t, err)
		require.Equal(t, added, counts[id].Counts.Added)
		require.Equal(t, 1, counts[id].RecheckCounts["seeding"])
		require.Equal(t, added-1, counts[id].RecheckCounts["checking"])
	}
}

func checkRunRechecks(t *testing.T, rig *historyRig) {
	t.Helper()
	rig.instance(1)
	id := rig.libraryRun(1, time.Now())
	rssID := rig.rssRun(time.Now())
	require.Equal(t, id, rssID)
	rssCopy, interrupted := new(runhistory.Recheck), new(runhistory.Recheck)
	rssEstimate := &runhistory.RecoveryEstimate{CopyFiles: 1, CopyBytes: 5 << 30}
	libraryEstimate := &runhistory.RecoveryEstimate{KeptFiles: 2, KeptBytes: 7 << 30, CopyFiles: 1, CopyBytes: 32768, PendingBytes: 1024}
	rig.record(runhistory.RSS, rssID,
		runhistory.Result{Reason: runresult.Added, Recheck: interrupted},
		runhistory.Result{Reason: runresult.Exists, Recheck: new(runhistory.Recheck)},
		runhistory.Result{Reason: runresult.AddedHardlink, Recheck: rssCopy},
	)
	recorder := rig.history.Record(runhistory.Library, id)
	first, second, third, lost := new(runhistory.Recheck), new(runhistory.Recheck), new(runhistory.Recheck), new(runhistory.Recheck)
	copyOfSource := func(check *runhistory.Recheck) runhistory.Result {
		return runhistory.Result{Reason: runresult.AddedHardlink, TorrentHash: "abcdef0123456789abcdef0123456789abcdef01", Recheck: check}
	}
	recorder.Add(t.Context(), copyOfSource(first), copyOfSource(second), copyOfSource(third), copyOfSource(lost), copyOfSource(nil))
	first.Finish(t.Context(), runhistory.Seeding, 0)
	second.FinishWithEstimate(t.Context(), runhistory.OverBudget, 32768, libraryEstimate)
	recorder.Close(t.Context())
	rssCopy.FinishWithEstimate(t.Context(), runhistory.ContentMismatch, 16384, rssEstimate)
	rss, err := rig.history.Results(t.Context(), runhistory.RSS, rssID, true, runhistory.Query{})
	require.NoError(t, err)
	require.Equal(t, rssEstimate, rss.Results[1].Recovery)

	before, err := rig.history.Results(t.Context(), runhistory.Library, id, true, runhistory.Query{})
	require.NoError(t, err)
	require.Len(t, before.Results, 5)
	require.Equal(t, runhistory.Seeding, before.Results[0].Recheck)
	require.Equal(t, runhistory.OverBudget, before.Results[1].Recheck)
	require.Equal(t, int64(32768), before.Results[1].MissingBytes)
	require.Equal(t, libraryEstimate, before.Results[1].Recovery)
	require.Nil(t, before.Results[0].Recovery)
	require.Equal(t, runhistory.Rechecking, before.Results[2].Recheck)
	require.Empty(t, before.Results[4].Recheck)

	third.Finish(t.Context(), runhistory.ContentMismatch, 4096)
	third.Finish(t.Context(), runhistory.Seeding, 0)
	require.NoError(t, rig.history.InterruptRechecks(t.Context()))
	rssCounts, err := rig.history.RunCounts(t.Context(), runhistory.RSS, []int64{rssID})
	require.NoError(t, err)
	require.Equal(t, map[string]int{"mismatch": 1, "unavailable": 1}, rssCounts[rssID].RecheckCounts)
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
	require.Equal(t, map[string]int{"seeding": 1, "over_budget": 1, "mismatch": 1, "unavailable": 1}, counts[id].RecheckCounts)

	id = rig.libraryRun(1, time.Now())
	recorder = rig.history.Record(runhistory.Library, id)
	check := new(runhistory.Recheck)
	recorder.AddWithLostReply(t.Context(), copyOfSource(check))
	committed, err := rig.history.Results(t.Context(), runhistory.Library, id, true, runhistory.Query{})
	check.FinishWithEstimate(t.Context(), runhistory.ContentMismatch, 8192, libraryEstimate)
	recorder.Close(t.Context())
	require.NoError(t, err)
	require.Len(t, committed.Results, 1)
	require.Equal(t, runhistory.Rechecking, committed.Results[0].Recheck)
	retried, err := rig.history.Results(t.Context(), runhistory.Library, id, true, runhistory.Query{})
	require.NoError(t, err)
	require.Len(t, retried.Results, 1)
	require.Equal(t, 1, retried.ClassCounts.Added)
	require.Equal(t, runhistory.ContentMismatch, retried.Results[0].Recheck)
	require.Equal(t, int64(8192), retried.Results[0].MissingBytes)
	require.Equal(t, libraryEstimate, retried.Results[0].Recovery)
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

type failedRecheckWrites struct {
	dbinterface.Querier
	mu       sync.Mutex
	attempts int
	canceled bool
	recovers time.Time
	saved    [][]any
}

func (db *failedRecheckWrites) ExecContext(ctx context.Context, _ string, args ...any) (sql.Result, error) {
	db.mu.Lock()
	defer db.mu.Unlock()
	db.attempts++
	if err := ctx.Err(); err != nil {
		db.canceled = true
		return nil, err
	}
	if !db.recovers.IsZero() && !time.Now().Before(db.recovers) {
		db.saved = append(db.saved, args)
		return nil, nil
	}
	return nil, sql.ErrConnDone
}

func TestRSSRecheckSurvivesAnExtendedWriterOutage(t *testing.T) {
	rig := newSQLiteRig(t)
	small := checkRSSWriterOutage(t, rig, 1)
	large := checkRSSWriterOutage(t, rig, 100)
	require.NotEmpty(t, small, "report the outage")
	logbudget.AssertFlat(t, small, large)
}

func checkRSSWriterOutage(t *testing.T, rig *historyRig, copies int) logbudget.Lines {
	t.Helper()
	id := rig.rssRun(time.Now())
	db := &failedRecheckWrites{Querier: rig.db}
	hub := activity.NewHub()
	recorder := runhistory.New(db, hub).Record(runhistory.RSS, id)
	checks := make([]runhistory.Recheck, copies)
	want := make([][]any, copies)
	for i := range checks {
		recorder.Add(t.Context(), runhistory.Result{Reason: runresult.AddedHardlink, Recheck: &checks[i]})
		want[i] = []any{"mismatch", int64(8192 + i), "", "rss", id, int64(i + 1)}
	}
	recorder.Close(t.Context())
	events, unsubscribe := hub.Subscribe()
	defer unsubscribe()

	db.Querier = nil
	lines := logbudget.Count(t, func() {
		synctest.Test(t, func(t *testing.T) {
			db.recovers = time.Now().Add(2 * time.Minute)
			for i := range checks {
				checks[i].Finish(t.Context(), runhistory.ContentMismatch, int64(8192+i))
			}
			time.Sleep(2 * time.Minute)
			synctest.Wait()
			require.Empty(t, events, "do not announce a result before it is saved")
			time.Sleep(2 * time.Minute)
		})
	})
	require.ElementsMatch(t, want, db.saved)
	require.Equal(t, 6*copies, db.attempts, "four initial attempts and two slow retries per copy")
	require.Len(t, events, 1)
	require.Equal(t, fmt.Sprintf("rss:%d:recheck", id), (<-events).ResourceID)
	return lines
}

func TestLibraryRecheckStopsRetryingWhenTheWriterStaysDown(t *testing.T) {
	rig := newSQLiteRig(t)
	rig.instance(1)
	id := rig.libraryRun(1, time.Now())
	db := &failedRecheckWrites{Querier: rig.db}
	hub := activity.NewHub()
	recorder := runhistory.New(db, hub).Record(runhistory.Library, id)
	check := new(runhistory.Recheck)
	recorder.Add(t.Context(), runhistory.Result{Reason: runresult.AddedHardlink, Recheck: check})
	recorder.Close(t.Context())
	events, unsubscribe := hub.Subscribe()
	defer unsubscribe()

	db.Querier = nil
	synctest.Test(t, func(t *testing.T) {
		ctx, stop := context.WithCancel(t.Context())
		stop()
		check.Finish(ctx, runhistory.Seeding, 0)
		time.Sleep(3 * time.Minute)
		synctest.Wait()
		require.False(t, db.canceled, "the first write and three short retries survive cancellation")
		require.Equal(t, 4, db.attempts, "stop retrying when the worker shuts down")
	})
	require.Empty(t, events, "an unsaved recheck must not announce a completion")
}
