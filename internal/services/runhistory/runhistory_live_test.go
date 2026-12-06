// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package runhistory_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/activity"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

type events struct {
	mu   sync.Mutex
	seen []activity.Event
}

func (e *events) Publish(ev activity.Event) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.seen = append(e.seen, ev)
}

func (e *events) all() []activity.Event {
	e.mu.Lock()
	defer e.mu.Unlock()
	return append([]activity.Event(nil), e.seen...)
}

func TestASavedBatchPublishesALiveEventThatNamesTheRun(t *testing.T) {
	t.Parallel()
	db := testdb.NewMigratedSQLite(t, "run-history-live")
	published := &events{}
	rig := &historyRig{t: t, ctx: t.Context(), db: db, history: runhistory.New(db, published)}
	run := rig.rssRun(time.Now())

	rig.record(runhistory.RSS, run, result(runresult.NoMatch, "Lantern.Coast.S02E04.1080p.WEB-DL-NOVA"))

	require.Equal(t, []activity.Event{{Kind: activity.KindRunResults, ResourceID: "rss:" + strconv.FormatInt(run, 10)}}, published.all())
}

func TestALiveRunPublishesAtMostOnceASecond(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var saved, published atomic.Int32
		recorder := runhistory.RecordAnnounced(func(_ context.Context, results int) error {
			saved.Add(int32(results))
			return nil
		}, func() { published.Add(1) })

		for i := range 250 {
			recorder.Add(t.Context(), result(runresult.NoMatch, fmt.Sprintf("Lantern.Coast.S02E%03d.1080p.WEB-DL-NOVA", i)))
		}
		synctest.Wait()
		require.Equal(t, int32(200), saved.Load(), "two full batches are saved at once")
		require.Zero(t, published.Load(), "the saves wait for the second to end before they are announced")

		time.Sleep(time.Second)
		synctest.Wait()
		require.Equal(t, int32(250), saved.Load())
		require.Equal(t, int32(1), published.Load(), "three saves in one second are announced once")

		time.Sleep(5 * time.Second)
		synctest.Wait()
		require.Equal(t, int32(1), published.Load(), "a run with nothing new announces nothing")

		recorder.Add(t.Context(), result(runresult.Added, "Amber.Lantern.S01E05.1080p.WEB-DL-KIRI"))
		recorder.Close(t.Context())
		require.Equal(t, int32(2), published.Load(), "the last save of a run is announced")
	})
}

func TestAPageCountsTheNewResultsOfEachReason(t *testing.T) {
	t.Parallel()
	rig := newSQLiteRig(t)
	run := rig.rssRun(time.Now())
	recorder := rig.history.Record(runhistory.RSS, run)
	for i := range 100 {
		recorder.Add(rig.ctx, result(runresult.NoMatch, fmt.Sprintf("first-%03d", i)))
	}
	first := rig.page(run, runhistory.Query{})

	recorder.Add(rig.ctx,
		result(runresult.NoMatch, "late-skipped"),
		result(runresult.DownloadFailed, "late-failed"),
		result(runresult.Added, "late-added"),
		result(runresult.Exists, "late-exists"),
		result(runresult.AlignmentFailed, "late-stranded"),
	)
	recorder.Close(rig.ctx)

	later := rig.page(run, runhistory.Query{UpTo: first.UpTo})
	require.Equal(t, 5, later.NewResults)
	require.Equal(t, runhistory.ReasonCounts{
		runresult.ClassSkipped:  {"no_match": 1},
		runresult.ClassFailed:   {"download_failed": 1},
		runresult.ClassAdded:    {"added": 1},
		runresult.ClassExists:   {"exists": 1},
		runresult.ClassStranded: {"alignment_failed": 1},
	}, later.NewReasonCounts)

	searched := rig.page(run, runhistory.Query{UpTo: first.UpTo, Search: "late-f"})
	require.Equal(t, runhistory.ReasonCounts{runresult.ClassFailed: {"download_failed": 1}}, searched.NewReasonCounts, "the new results follow the search")
	require.Equal(t, runhistory.ClassCounts{Failed: 1}, searched.ClassCounts, "the counts of a search keep growing while the shown lines stay")
	require.Zero(t, searched.Total)
	require.Empty(t, rig.page(run, runhistory.Query{}).NewReasonCounts)
}

func TestARunThatChecksItemsWithoutResultsStillSavesAndAnnouncesItsProgress(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var savedFacts, published atomic.Int32
		recorder := runhistory.RecordAnnounced(func(context.Context, int) error { return nil }, func() { published.Add(1) }).
			WithRowFacts(func(context.Context, runhistory.ClassCounts) error {
				savedFacts.Add(1)
				return nil
			})
		defer recorder.Close(t.Context())

		for range 40 {
			recorder.Progressed(t.Context())
		}
		synctest.Wait()
		require.Zero(t, published.Load())

		time.Sleep(time.Second)
		synctest.Wait()
		require.Equal(t, int32(1), savedFacts.Load(), "the checked count is saved once in the second")
		require.Equal(t, int32(1), published.Load())
	})
}

func TestTheRowFactsOfARunGetTheCountsOfItsSavedResults(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var seen []runhistory.ClassCounts
		recorder := runhistory.RecordAnnounced(func(context.Context, int) error { return nil }, func() {}).
			WithRowFacts(func(_ context.Context, saved runhistory.ClassCounts) error {
				seen = append(seen, saved)
				return nil
			})
		recorder.Add(t.Context(), result(runresult.Added, "Amber.Lantern.S01E05.1080p.WEB-DL-KIRI"), result(runresult.NoMatch, "Lantern.Coast.S02E04.1080p.WEB-DL-NOVA"))
		time.Sleep(time.Second)
		synctest.Wait()

		recorder.Add(t.Context(), result(runresult.DownloadFailed, "Cedar.Harbor.S01E01.1080p.WEB-DL-GRP"))
		recorder.Close(t.Context())

		require.Equal(t, []runhistory.ClassCounts{{Added: 1, Skipped: 1}, {Added: 1, Skipped: 1, Failed: 1}}, seen)
	})
}

func TestAnIdleRunStopsItsTimer(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var published atomic.Int32
		recorder := runhistory.RecordAnnounced(func(context.Context, int) error { return nil }, func() { published.Add(1) })
		defer recorder.Close(t.Context())

		recorder.Add(t.Context(), result(runresult.NoMatch, "Lantern.Coast.S02E04.1080p.WEB-DL-NOVA"))
		time.Sleep(time.Second)
		synctest.Wait()
		require.Equal(t, int32(1), published.Load())
		require.False(t, recorder.Ticking(), "a run with nothing left to save or announce sets no timer")
	})
}

func TestAFailingProgressSaveWarnsOnceUntilItSucceedsAgain(t *testing.T) {
	var out bytes.Buffer
	previous := log.Logger
	log.Logger = zerolog.New(&out)
	t.Cleanup(func() { log.Logger = previous })

	synctest.Test(t, func(t *testing.T) {
		outcomes := []error{errors.New("database is locked"), errors.New("database is locked"), nil, errors.New("database is locked"), errors.New("database is locked")}
		recorder := runhistory.RecordAnnounced(func(context.Context, int) error { return nil }, func() {}).
			WithRowFacts(func(context.Context, runhistory.ClassCounts) error {
				err := outcomes[0]
				outcomes = outcomes[1:]
				return err
			})
		for range 4 {
			recorder.Progressed(t.Context())
			time.Sleep(time.Second)
			synctest.Wait()
		}
		recorder.Progressed(t.Context())
		recorder.Close(t.Context())
		require.Empty(t, outcomes)
	})

	require.Equal(t, 2, strings.Count(out.String(), "Failed to save the progress of a run"), out.String())
}
