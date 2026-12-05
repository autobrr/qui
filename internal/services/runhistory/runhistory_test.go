// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package runhistory_test

import (
	"context"
	"errors"
	"fmt"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

type historyRig struct {
	t       *testing.T
	ctx     context.Context
	db      *database.DB
	history *runhistory.History
}

func newSQLiteRig(t *testing.T) *historyRig {
	t.Helper()
	db := testdb.NewMigratedSQLite(t, "run-history")
	return &historyRig{t: t, ctx: t.Context(), db: db, history: runhistory.New(db)}
}

func newPostgresRig(t *testing.T) *historyRig {
	t.Helper()
	db := testdb.NewMigratedPostgres(t, "run_history")
	return &historyRig{t: t, ctx: t.Context(), db: db, history: runhistory.New(db)}
}

func (r *historyRig) rssRun(startedAt time.Time) int64 {
	r.t.Helper()
	var id int64
	require.NoError(r.t, r.db.QueryRowContext(r.ctx, `
		INSERT INTO cross_seed_runs (triggered_by, mode, status, started_at, results_kept)
		VALUES ('scheduler', 'auto', 'success', ?, TRUE)
		RETURNING id`, startedAt.UTC()).Scan(&id))
	return id
}

func (r *historyRig) libraryRun(instanceID int, startedAt time.Time) int64 {
	r.t.Helper()
	var id int64
	require.NoError(r.t, r.db.QueryRowContext(r.ctx, `
		INSERT INTO cross_seed_search_runs (instance_id, status, started_at)
		VALUES (?, 'success', ?)
		RETURNING id`, instanceID, startedAt.UTC()).Scan(&id))
	return id
}

func (r *historyRig) instance(id int) {
	r.t.Helper()
	_, err := r.db.ExecContext(r.ctx, `INSERT INTO string_pool (value) VALUES (?) ON CONFLICT DO NOTHING`, fmt.Sprintf("instance-%d", id))
	require.NoError(r.t, err)
	_, err = r.db.ExecContext(r.ctx, `
		INSERT INTO instances (id, name_id, host_id, username_id, password_encrypted)
		VALUES (?, (SELECT id FROM string_pool WHERE value = ?), (SELECT id FROM string_pool WHERE value = ?), (SELECT id FROM string_pool WHERE value = ?), 'x')`,
		id, fmt.Sprintf("instance-%d", id), fmt.Sprintf("instance-%d", id), fmt.Sprintf("instance-%d", id))
	require.NoError(r.t, err)
}

func (r *historyRig) record(kind runhistory.Kind, runID int64, results ...runhistory.Result) {
	r.t.Helper()
	recorder := r.history.Record(kind, runID)
	recorder.Add(r.ctx, results...)
	recorder.Close(r.ctx)
}

func (r *historyRig) page(runID int64, query runhistory.Query) *runhistory.Page {
	r.t.Helper()
	page, err := r.history.Results(r.ctx, runhistory.RSS, runID, true, query)
	require.NoError(r.t, err)
	return page
}

func (r *historyRig) runExists(table string, id int64) bool {
	r.t.Helper()
	var n int
	require.NoError(r.t, r.db.QueryRowContext(r.ctx, `SELECT COUNT(*) FROM `+table+` WHERE id = ?`, id).Scan(&n))
	return n == 1
}

func titles(page *runhistory.Page) []string {
	out := make([]string, 0, len(page.Results))
	for _, line := range page.Results {
		out = append(out, line.Title)
	}
	return out
}

func result(reason runresult.Reason, title string) runhistory.Result {
	return runhistory.Result{Reason: reason, ReleaseTitle: title, IndexerName: "Indexer"}
}

func TestResultsComeInClassOrderWithNoMatchLast(t *testing.T) {
	t.Parallel()
	rig := newSQLiteRig(t)
	run := rig.rssRun(time.Now())
	rig.record(runhistory.RSS, run,
		result(runresult.NoMatch, "skipped-no-match-1"),
		result(runresult.Exists, "exists-1"),
		result(runresult.SkippedRecheck, "skipped-recheck-1"),
		result(runresult.Added, "added-1"),
		result(runresult.DownloadFailed, "failed-1"),
		result(runresult.AlignmentFailed, "stranded-1"),
		result(runresult.NoMatch, "skipped-no-match-2"),
		result(runresult.Error, "failed-2"),
	)

	require.Equal(t, []string{
		"failed-1", "failed-2", "stranded-1", "added-1", "exists-1",
		"skipped-recheck-1", "skipped-no-match-1", "skipped-no-match-2",
	}, titles(rig.page(run, runhistory.Query{})))

	require.Equal(t, []string{"skipped-recheck-1", "skipped-no-match-1", "skipped-no-match-2"},
		titles(rig.page(run, runhistory.Query{Class: runresult.ClassSkipped})), "with class=skipped, no match comes last")
}

func TestWouldAddResultsComeFirstInADryRun(t *testing.T) {
	t.Parallel()
	rig := newSQLiteRig(t)
	run := rig.rssRun(time.Now())
	rig.record(runhistory.RSS, run,
		result(runresult.NoMatch, "no-match"),
		result(runresult.LookupFailed, "failed"),
		result(runresult.WouldAdd, "would-add"),
	)

	page := rig.page(run, runhistory.Query{})
	require.Equal(t, []string{"would-add", "failed", "no-match"}, titles(page))
	require.Equal(t, "would_add", page.Results[0].Reason)
	require.Equal(t, runresult.ClassSkipped, page.Results[0].Class)
}

func TestPageCountsAndFilters(t *testing.T) {
	t.Parallel()
	rig := newSQLiteRig(t)
	run := rig.rssRun(time.Now())
	rig.record(runhistory.RSS, run,
		result(runresult.Added, "added"),
		result(runresult.NoMatch, "no-match-1"),
		result(runresult.NoMatch, "no-match-2"),
		result(runresult.SkippedRecheck, "recheck"),
		result(runresult.DownloadFailed, "failed"),
	)

	page := rig.page(run, runhistory.Query{})
	require.Equal(t, 5, page.Total)
	require.Equal(t, runhistory.ClassCounts{Added: 1, Skipped: 3, Failed: 1}, page.ClassCounts)
	require.Equal(t, runhistory.ReasonCounts{"added": {"added": 1}, "skipped": {"no_match": 2, "skipped_recheck": 1}, "failed": {"download_failed": 1}}, page.ReasonCounts)
	require.True(t, page.ResultsKept)
	require.True(t, page.SkippedKept)
	require.Equal(t, int64(5), page.UpTo)

	byReason := rig.page(run, runhistory.Query{Reason: "no_match"})
	require.Equal(t, []string{"no-match-1", "no-match-2"}, titles(byReason))
	require.Equal(t, 2, byReason.Total)
	require.Equal(t, page.ClassCounts, byReason.ClassCounts, "the counts are of the whole run")

	byClass := rig.page(run, runhistory.Query{Class: runresult.ClassFailed})
	require.Equal(t, []string{"failed"}, titles(byClass))
	require.Equal(t, 1, byClass.Total)
}

func TestSearchMatchesTitleTorrentAndDetailWithoutCase(t *testing.T) {
	t.Parallel()
	rig := newSQLiteRig(t)
	run := rig.rssRun(time.Now())
	rig.record(runhistory.RSS, run,
		runhistory.Result{Reason: runresult.NoMatch, ReleaseTitle: "Show.S01E58.1080p.WEB-DL-GRP"},
		runhistory.Result{Reason: runresult.Exists, ReleaseTitle: "Other.Release.2024", TorrentName: "My.Local.Show.Torrent"},
		runhistory.Result{Reason: runresult.DownloadFailed, ReleaseTitle: "Third.Release", Detail: "torrent download from indexer.example.invalid failed: 503"},
		runhistory.Result{Reason: runresult.NoMatch, ReleaseTitle: "Fourth_100%_Release"},
	)

	require.Equal(t, []string{"Show.S01E58.1080p.WEB-DL-GRP"}, titles(rig.page(run, runhistory.Query{Search: "s01e58"})))
	require.Equal(t, []string{"Other.Release.2024"}, titles(rig.page(run, runhistory.Query{Search: "LOCAL.SHOW"})))
	require.Equal(t, []string{"Third.Release"}, titles(rig.page(run, runhistory.Query{Search: "503"})))
	require.Equal(t, []string{"Fourth_100%_Release"}, titles(rig.page(run, runhistory.Query{Search: "_100%"})), "% and _ match only themselves")
	require.Empty(t, titles(rig.page(run, runhistory.Query{Search: "Show%1080p"})))
	require.Equal(t, 1, rig.page(run, runhistory.Query{Search: "503"}).Total)

	require.Equal(t, []string{"Show.S01E58.1080p.WEB-DL-GRP"}, titles(rig.page(run, runhistory.Query{Search: "show  1080p"})), "the words of a search match across the dots of a name")
	require.Equal(t, []string{"Other.Release.2024"}, titles(rig.page(run, runhistory.Query{Search: "local show"})))
	require.Empty(t, titles(rig.page(run, runhistory.Query{Search: "show 2160p"})), "each word must match")
}

func TestUpToReadsTheSameResultsWhileTheRunAddsMore(t *testing.T) {
	t.Parallel()
	rig := newSQLiteRig(t)
	run := rig.rssRun(time.Now())
	recorder := rig.history.Record(runhistory.RSS, run)
	for i := range 150 {
		recorder.Add(rig.ctx, result(runresult.NoMatch, fmt.Sprintf("first-%03d", i)))
	}

	first := rig.page(run, runhistory.Query{Limit: 100})
	require.Len(t, first.Results, 100)
	require.Equal(t, int64(100), first.UpTo, "the recorder saved one batch of 100")
	require.Equal(t, 100, first.Total)

	recorder.Add(rig.ctx, result(runresult.Added, "late-added"))
	recorder.Close(rig.ctx)

	second := rig.page(run, runhistory.Query{Limit: 100, Offset: 100, UpTo: first.UpTo})
	require.Empty(t, second.Results, "the page ends where the first read ended")
	require.Equal(t, 100, second.Total)
	require.Equal(t, int64(100), second.UpTo)
	require.Equal(t, 51, second.NewResults, "the results after upTo are counted")

	again := rig.page(run, runhistory.Query{Limit: 50, Offset: 50, UpTo: first.UpTo})
	require.Equal(t, titles(first)[50:], titles(again), "a later page with upTo reads the same lines")

	fresh := rig.page(run, runhistory.Query{Limit: 1})
	require.Equal(t, []string{"late-added"}, titles(fresh))
	require.Equal(t, 151, fresh.Total)
	require.Zero(t, fresh.NewResults)
}

func TestLimitDefaultsTo100AndStopsAt200(t *testing.T) {
	t.Parallel()
	rig := newSQLiteRig(t)
	run := rig.rssRun(time.Now())
	results := make([]runhistory.Result, 0, 250)
	for i := range 250 {
		results = append(results, result(runresult.NoMatch, fmt.Sprintf("item-%03d", i)))
	}
	rig.record(runhistory.RSS, run, results...)

	require.Len(t, rig.page(run, runhistory.Query{}).Results, 100)
	require.Len(t, rig.page(run, runhistory.Query{Limit: 500}).Results, 200)
}

func TestDetailKeepsOnlyTheHostOfAURL(t *testing.T) {
	t.Parallel()
	rig := newSQLiteRig(t)
	run := rig.rssRun(time.Now())
	rig.record(runhistory.RSS, run, runhistory.Result{
		Reason: runresult.DownloadFailed,
		Detail: "GET https://indexer.example.invalid/dl/secret-path/item.torrent?apikey=fake-apikey&passkey=fake-passkey: 503",
	})

	var stored string
	require.NoError(t, rig.db.QueryRowContext(rig.ctx, `SELECT detail FROM run_results WHERE run_id = ?`, run).Scan(&stored))
	require.Contains(t, stored, "indexer.example.invalid")
	for _, leaked := range []string{"secret-path", "fake-apikey", "fake-passkey", "apikey="} {
		require.NotContains(t, stored, leaked)
	}
}

func TestUnknownStoredReasonReadsAsUnknownWithTheCodeAsDetail(t *testing.T) {
	t.Parallel()
	rig := newSQLiteRig(t)
	run := rig.rssRun(time.Now())
	_, err := rig.db.ExecContext(rig.ctx, `
		INSERT INTO run_results (run_kind, run_id, seq, result_class, reason, created_at)
		VALUES ('rss', ?, 1, 'failed', 'reason_from_a_later_version', ?)`, run, time.Now().UTC())
	require.NoError(t, err)

	page := rig.page(run, runhistory.Query{})
	require.Len(t, page.Results, 1)
	require.Equal(t, runresult.Unknown, page.Results[0].Reason)
	require.Equal(t, runresult.ClassFailed, page.Results[0].Class)
	require.Equal(t, "reason_from_a_later_version", page.Results[0].Detail)
}

func TestARunWithoutKeptResultsSaysSo(t *testing.T) {
	t.Parallel()
	rig := newSQLiteRig(t)
	run := rig.rssRun(time.Now())

	page, err := rig.history.Results(rig.ctx, runhistory.RSS, run, false, runhistory.Query{})
	require.NoError(t, err)
	require.False(t, page.ResultsKept)
	require.Empty(t, page.Results)
	require.NotNil(t, page.Results)
}

func TestSQLiteRetention(t *testing.T) {
	t.Parallel()
	checkRetention(t, newSQLiteRig(t))
}

func TestPostgresIntegrationRetention(t *testing.T) {
	t.Parallel()
	checkRetention(t, newPostgresRig(t))
}

func TestPostgresIntegrationSearchAndOrder(t *testing.T) {
	t.Parallel()
	rig := newPostgresRig(t)
	run := rig.rssRun(time.Now())
	rig.record(runhistory.RSS, run,
		runhistory.Result{Reason: runresult.NoMatch, ReleaseTitle: "Show.S01E58.1080p.WEB-DL-GRP"},
		runhistory.Result{Reason: runresult.Exists, ReleaseTitle: "Other.Release.2024", TorrentName: "My.Local.Show.Torrent"},
		runhistory.Result{Reason: runresult.DownloadFailed, ReleaseTitle: "Third.Release", Detail: "Torrent download failed: 503"},
		runhistory.Result{Reason: runresult.NoMatch, ReleaseTitle: "Fourth_100%_Release"},
		runhistory.Result{Reason: runresult.NoMatch, ReleaseTitle: "Fifth.Release\xff", Detail: "a NUL\x00byte"},
	)

	require.Equal(t, []string{"Third.Release", "Other.Release.2024", "Show.S01E58.1080p.WEB-DL-GRP", "Fourth_100%_Release", "Fifth.Release\uFFFD"}, titles(rig.page(run, runhistory.Query{})),
		"Postgres stores a name with invalid UTF-8 and a detail with a NUL byte")
	require.Equal(t, []string{"Show.S01E58.1080p.WEB-DL-GRP"}, titles(rig.page(run, runhistory.Query{Search: "s01e58"})))
	require.Equal(t, []string{"Other.Release.2024"}, titles(rig.page(run, runhistory.Query{Search: "LOCAL.SHOW"})))
	require.Equal(t, []string{"Third.Release"}, titles(rig.page(run, runhistory.Query{Search: "TORRENT DOWNLOAD"})))
	require.Equal(t, []string{"Fourth_100%_Release"}, titles(rig.page(run, runhistory.Query{Search: "_100%"})))
	require.Empty(t, titles(rig.page(run, runhistory.Query{Search: "Show%1080p"})))
	require.Equal(t, []string{"Show.S01E58.1080p.WEB-DL-GRP"}, titles(rig.page(run, runhistory.Query{Search: "SHOW 1080p"})))
	require.Empty(t, titles(rig.page(run, runhistory.Query{Search: "show 2160p"})))

	searched := rig.page(run, runhistory.Query{Search: "release", Class: runresult.ClassFailed})
	require.Equal(t, runhistory.ClassCounts{Exists: 1, Skipped: 2, Failed: 1}, searched.ClassCounts, "a search counts only its matches")
	require.Equal(t, runhistory.ReasonCounts{"exists": {"exists": 1}, "skipped": {"no_match": 2}, "failed": {"download_failed": 1}}, searched.ReasonCounts)
}

func checkRetention(t *testing.T, rig *historyRig) {
	t.Helper()
	now := time.Now()

	old := make([]int64, 12)
	for i := 11; i >= 0; i-- {
		old[i] = rig.rssRun(now.Add(-8*24*time.Hour - time.Duration(i)*time.Hour))
		rig.record(runhistory.RSS, old[i], result(runresult.NoMatch, "old-no-match"), result(runresult.Added, "old-added"))
	}
	for _, run := range old[:10] {
		require.True(t, rig.runExists("cross_seed_runs", run), "a run among the 10 newest stays after 7 days")
	}
	for _, run := range old[10:] {
		require.False(t, rig.runExists("cross_seed_runs", run), "a run older than 7 days and outside the 10 newest goes")
		page := rig.page(run, runhistory.Query{})
		require.Empty(t, page.Results, "its results go with it")
		require.Equal(t, runhistory.ClassCounts{}, page.ClassCounts, "and its counts")
	}

	recent := make([]int64, 0, 12)
	for i := range 12 {
		run := rig.rssRun(now.Add(-time.Duration(12-i) * time.Hour))
		rig.record(runhistory.RSS, run, result(runresult.NoMatch, "recent-no-match"), result(runresult.Added, "recent-added"))
		recent = append(recent, run)
	}

	for _, run := range recent[:2] {
		require.True(t, rig.runExists("cross_seed_runs", run), "a run younger than 7 days stays")
		page := rig.page(run, runhistory.Query{})
		require.Equal(t, []string{"recent-added"}, titles(page), "outside the 10 newest, the skipped results go and the others stay")
		require.Equal(t, runhistory.ClassCounts{Added: 1, Skipped: 1}, page.ClassCounts, "the counts stay after the prune")
		require.Equal(t, runhistory.ReasonCounts{"added": {"added": 1}, "skipped": {"no_match": 1}}, page.ReasonCounts)
		require.False(t, page.SkippedKept)
	}
	for _, run := range recent[2:] {
		page := rig.page(run, runhistory.Query{})
		require.Equal(t, []string{"recent-added", "recent-no-match"}, titles(page), "the 10 newest keep their skipped results")
		require.True(t, page.SkippedKept)
	}
	for _, run := range old {
		require.False(t, rig.runExists("cross_seed_runs", run), "the old runs are outside the 10 newest now")
	}

	rig.instance(1)
	rig.instance(2)
	first, second := make([]int64, 0, 11), make([]int64, 0, 11)
	for i := range 11 {
		first = append(first, rig.libraryRun(1, now.Add(-8*24*time.Hour-time.Duration(i)*time.Hour)))
		second = append(second, rig.libraryRun(2, now.Add(-9*24*time.Hour-time.Duration(i)*time.Hour)))
	}
	require.NoError(t, rig.history.Prune(rig.ctx, runhistory.Library))
	for _, runs := range [][]int64{first, second} {
		for _, run := range runs[:10] {
			require.True(t, rig.runExists("cross_seed_search_runs", run), "Library counts the 10 newest per instance")
		}
		require.False(t, rig.runExists("cross_seed_search_runs", runs[10]))
	}
}

func TestTheLastSaveOfARunTriesAgainWhenTheDatabaseFailsForAMoment(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var saved, fails atomic.Int32
		recorder := runhistory.RecordInto(func(_ context.Context, results int) error {
			if fails.Add(-1) >= 0 {
				return errors.New("database is locked")
			}
			saved.Add(int32(results))
			return nil
		})
		recorder.Add(t.Context(),
			runhistory.Result{Reason: runresult.NoMatch, ReleaseTitle: "Lantern.Coast.S02E04.1080p.WEB-DL-NOVA"},
			runhistory.Result{Reason: runresult.Added, ReleaseTitle: "Amber.Lantern.S01E05.1080p.WEB-DL-KIRI"},
		)

		fails.Store(1)
		recorder.Close(t.Context())

		require.Equal(t, int32(2), saved.Load(), "the results of a run that ends while the database fails once are kept")
	})
}

func TestResultsAreSavedWhileTheRunWaitsOnTheNextCandidate(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var saved atomic.Int32
		recorder := runhistory.RecordInto(func(_ context.Context, results int) error {
			saved.Add(int32(results))
			return nil
		})
		defer recorder.Close(t.Context())
		recorder.Add(t.Context(), runhistory.Result{Reason: runresult.NoMatch, ReleaseTitle: "Lantern.Coast.S02E04.1080p.WEB-DL-NOVA"})

		time.Sleep(2 * time.Second)
		synctest.Wait()

		require.Equal(t, int32(1), saved.Load(), "a result is saved a second after it arrives, with no new result after it")
	})
}

func TestARunWithNoSkippedResultsDoesNotSayItsSkippedResultsWereRemoved(t *testing.T) {
	t.Parallel()
	rig := newSQLiteRig(t)
	run := rig.rssRun(time.Now())
	rig.record(runhistory.RSS, run, runhistory.Result{Reason: runresult.Added, ReleaseTitle: "Amber.Lantern.S01E05.1080p.WEB-DL-KIRI"})

	require.True(t, rig.page(run, runhistory.Query{}).SkippedKept)
}

func TestASearchCountsOnlyTheResultsThatMatch(t *testing.T) {
	t.Parallel()
	rig := newSQLiteRig(t)
	run := rig.rssRun(time.Now())
	rig.record(runhistory.RSS, run,
		result(runresult.Added, "Lantern.Coast.S01E01"),
		result(runresult.NoMatch, "Lantern.Coast.S01E02"),
		result(runresult.NoMatch, "Other.Show.S01E01"),
		result(runresult.SkippedRecheck, "Lantern.Coast.S01E03"),
		result(runresult.DownloadFailed, "Other.Show.S01E02"),
	)

	page := rig.page(run, runhistory.Query{Search: "lantern"})
	require.Equal(t, runhistory.ClassCounts{Added: 1, Skipped: 2}, page.ClassCounts)
	require.Equal(t, runhistory.ReasonCounts{"added": {"added": 1}, "skipped": {"no_match": 1, "skipped_recheck": 1}}, page.ReasonCounts)

	skipped := rig.page(run, runhistory.Query{Search: "lantern", Class: runresult.ClassSkipped, Reason: "no_match"})
	require.Equal(t, []string{"Lantern.Coast.S01E02"}, titles(skipped))
	require.Equal(t, page.ClassCounts, skipped.ClassCounts, "a class or a reason does not narrow the counts of a search")
	require.Equal(t, page.ReasonCounts, skipped.ReasonCounts)
}

func TestRunCountsHoldTheCountsOfEachClassAndReason(t *testing.T) {
	t.Parallel()
	rig := newSQLiteRig(t)
	dry := rig.rssRun(time.Now())
	other := rig.rssRun(time.Now())
	rig.record(runhistory.RSS, dry,
		result(runresult.WouldAdd, "would-add-1"),
		result(runresult.WouldAdd, "would-add-2"),
		result(runresult.NoMatch, "no-match"),
		result(runresult.AlignmentFailed, "stranded"),
	)

	counts, err := rig.history.RunCounts(rig.ctx, runhistory.RSS, []int64{dry, other})
	require.NoError(t, err)
	require.Equal(t, runhistory.ClassCounts{Skipped: 3, Stranded: 1}, counts[dry].Classes)
	require.Equal(t, runhistory.ReasonCounts{"skipped": {"would_add": 2, "no_match": 1}, "stranded": {"alignment_failed": 1}}, counts[dry].Reasons)
	require.Equal(t, runhistory.RunCounts{Reasons: runhistory.ReasonCounts{}}, counts[other], "a run with no results has zero counts")
}

func TestASearchOnARunWhoseSkippedResultsWereRemovedCountsNoMatch(t *testing.T) {
	t.Parallel()
	rig := newSQLiteRig(t)
	now := time.Now()
	run := rig.rssRun(now.Add(-11 * time.Hour))
	rig.record(runhistory.RSS, run, result(runresult.NoMatch, "Lantern.Coast.S01E01"), result(runresult.NoMatch, "Other.Show.S01E01"))
	for i := range 10 {
		newer := rig.rssRun(now.Add(-time.Duration(10-i) * time.Hour))
		rig.record(runhistory.RSS, newer, result(runresult.NoMatch, "newer"))
	}
	require.False(t, rig.page(run, runhistory.Query{}).SkippedKept, "the run is outside the 10 newest")

	page := rig.page(run, runhistory.Query{Search: "lantern"})
	require.Empty(t, page.Results)
	require.Equal(t, runhistory.ClassCounts{}, page.ClassCounts, "a search counts only the results that are still kept")
	require.Equal(t, runhistory.ReasonCounts{}, page.ReasonCounts)
}
