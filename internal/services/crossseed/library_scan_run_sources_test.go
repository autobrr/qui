// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"database/sql"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/dbinterface"
	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/activity"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/notifications"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func namesBySource(page *runhistory.Page) map[string][]string {
	names := map[string][]string{}
	for i := range page.Results {
		names[page.Results[i].InstanceName] = append(names[page.Results[i].InstanceName], page.Results[i].TorrentName)
	}
	return names
}

func TestLibraryScanHistory_EachSourceSeesItsOwnPartOfTheRun(t *testing.T) {
	r := newClientsRig(t, "Movies", "TV", "Seeds")
	r.route("Movies", "Seeds")
	r.hold("Movies", "Movie1", "Movie2", "Movie3", "Shared")
	r.hold("TV", "Shared", "Show1")
	for _, label := range []string{"Shared", "Show1"} {
		delete(r.site.offers, label)
	}
	const shared = "Shared - Shared (2024) [FLAC]"

	end := r.scan("Movies", "TV")

	require.Equal(t, models.CrossSeedSearchRunStatusSuccess, end.run.Status)
	require.Zero(t, end.run.InstanceID, "no source owns the run")
	change := activity.Event{Kind: activity.KindCrossSeedSearch}
	require.Equal(t, []activity.Event{change, change}, r.activity.take(), "the start and the end reach the history of every instance")
	require.Equal(t, 3, end.run.CrossSeedsAdded)

	page, err := r.svc.SearchRunResults(t.Context(), end.run.ID, runhistory.Query{})
	require.NoError(t, err)
	require.Equal(t, map[string][]string{
		"Movies": {"Movie1 - Movie1 (2024) [FLAC]", "Movie2 - Movie2 (2024) [FLAC]", "Movie3 - Movie3 (2024) [FLAC]", shared},
		"TV":     {shared, "Show1 - Show1 (2024) [FLAC]"},
	}, namesBySource(page))
	for i := range page.Results {
		line := &page.Results[i]
		require.Equal(t, r.clients[line.InstanceName].id, line.InstanceID)
		destination := ""
		if line.Class == runresult.ClassAdded {
			destination = "Seeds"
		}
		require.Equal(t, destination, line.CrossSeedInstanceName)
	}

	list, err := r.svc.ListSearchRuns(t.Context(), r.clients["TV"].id, models.CrossSeedRunFilterAll, 10, 0)
	require.NoError(t, err)
	tv := list.Runs[0]
	require.Equal(t, [3]int{2, 0, 2}, [3]int{tv.Processed, tv.CrossSeedsAdded, tv.GazelleSummary[0].Asked})
	require.Zero(t, tv.GazelleSummary[0].Matched)
	require.Equal(t, [2]int{6, 3}, [2]int{end.run.GazelleSummary[0].Asked, end.run.GazelleSummary[0].Matched})
}

func TestLibraryScanHistory_ALostSourceMarksOnlyItsOwnHistory(t *testing.T) {
	for _, tt := range []struct {
		tv  models.SearchSourceState
		run models.CrossSeedSearchRunStatus
	}{
		{tv: models.SearchSourceNoMatches, run: models.CrossSeedSearchRunStatusPartial},
		{tv: models.SearchSourceNothingDue, run: models.CrossSeedSearchRunStatusPartial},
		{tv: models.SearchSourceDisabled, run: models.CrossSeedSearchRunStatusFailed},
	} {
		t.Run(string(tt.tv), func(t *testing.T) {
			r := newClientsRig(t, "Movies", "TV", "Seeds")
			r.route("Movies", "Seeds")
			if tt.tv == models.SearchSourceNothingDue {
				r.hold("TV", "Show1")
				r.scan("Movies", "TV")
			}
			if tt.tv == models.SearchSourceDisabled {
				r.turnOff("TV")
			}
			r.hold("Movies", "Movie1")
			r.site.during("Movie1", func() { r.down("Seeds") })

			end := r.scan("Movies", "TV")

			require.Equal(t, map[string]models.SearchSourceState{"Movies": models.SearchSourceInterrupted, "TV": tt.tv}, end.states())
			require.Equal(t, tt.run, end.run.Status)
			require.Contains(t, end.message(), "all 1 searched candidates failed")
			require.Equal(t, 1, r.events(notifications.EventCrossSeedSearchFailed))
			for name, want := range map[string]int{"Movies": 1, "TV": 0} {
				list, err := r.svc.ListSearchRuns(t.Context(), r.clients[name].id, models.CrossSeedRunFilterFailed, 10, 0)
				require.NoError(t, err)
				require.Len(t, list.Runs, want, name)
				require.Equal(t, want, list.FilterCounts.Failed, name)
			}
		})
	}
}

func TestLibraryScanHistory_KeepsASettledSourceBeforeTheNextOneSearches(t *testing.T) {
	r := newClientsRig(t, "Empty", "Movies", "TV")
	r.hold("Movies", "Movie1")
	r.hold("TV", "Show1")
	stored := map[string][]models.SearchSourceState{}
	for _, label := range []string{"Movie1", "Show1"} {
		r.site.during(label, func() {
			list, err := r.svc.ListSearchRuns(context.Background(), 0, models.CrossSeedRunFilterAll, 1, 0)
			if err != nil || len(list.Runs) == 0 {
				return
			}
			for i := range list.Runs[0].Sources {
				stored[label] = append(stored[label], list.Runs[0].Sources[i].State)
			}
		})
	}

	r.scan("Empty", "Movies", "TV")

	require.Equal(t, models.SearchSourceNoMatches, stored["Movie1"][0])
	require.True(t, stored["Movie1"][1].Open(), "its last torrent is not done yet")
	require.Equal(t, models.SearchSourceCompleted, stored["Show1"][1])
	require.True(t, stored["Show1"][2].Open())
}

func TestLibraryScanHistory_ARejectedKeyFailsARunThatLostASource(t *testing.T) {
	r := newClientsRig(t, "Movies", "TV")
	r.hold("Movies", "Movie1")
	r.hold("TV", "Show1")
	r.down("Movies")
	r.site.rejectKey.Store(true)

	end := r.scan("Movies", "TV")

	require.Equal(t, map[string]models.SearchSourceState{"Movies": models.SearchSourceUnavailable, "TV": models.SearchSourceCompleted}, end.states())
	require.Equal(t, models.CrossSeedSearchRunStatusFailed, end.run.Status, "no site answered a search")
	require.Contains(t, end.message(), "OPS rejected the API key")
	require.Equal(t, 1, end.sources["TV"].GazelleSummary[0].Failed)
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

func TestLibraryScanHistory_AnErrorAfterOneSourceIsDoneSendsAFailure(t *testing.T) {
	r := newClientsRig(t, "Movies", "TV")
	r.hold("TV", "Show1")
	r.sync.reading = func(instanceID int) error {
		if instanceID == r.clients["TV"].id {
			_, err := r.db.ExecContext(context.Background(), `DROP TABLE cross_seed_search_history`)
			assert.NoError(t, err)
		}
		return nil
	}

	end := r.scan("Movies", "TV")

	require.Contains(t, end.message(), "cross_seed_search_history")
	require.Equal(t, map[string]models.SearchSourceState{"Movies": models.SearchSourceNoMatches, "TV": models.SearchSourceStopped}, end.states())
	require.Equal(t, models.CrossSeedSearchRunStatusPartial, end.run.Status)
	require.Equal(t, 1, r.events(notifications.EventCrossSeedSearchFailed))
}

type combinedHistoryRig struct {
	t       *testing.T
	db      *database.DB
	svc     *Service
	store   *models.CrossSeedStore
	history *runhistory.History
	ids     map[string]int
}

func newCombinedHistoryRig(t *testing.T, db *database.DB) *combinedHistoryRig {
	t.Helper()
	store, err := models.NewCrossSeedStore(db, make([]byte, 32))
	require.NoError(t, err)
	instances, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	r := &combinedHistoryRig{t: t, db: db, store: store, history: runhistory.New(db, nil), ids: map[string]int{}}
	for _, name := range []string{"Movies", "TV"} {
		instance, err := instances.Create(t.Context(), name, "http://localhost:8080", "user", "pass", nil, nil, false, nil)
		require.NoError(t, err)
		r.ids[name] = instance.ID
	}
	r.svc = testService(t, Parts{
		Instances: instances, CrossSeedStore: store, RunHistory: r.history,
		Experimental: experimental.New([]string{string(experimental.MultiInstanceLibraryScan)}),
	})
	return r
}

func (r *combinedHistoryRig) start(ago time.Duration, names ...string) *models.CrossSeedSearchRun {
	r.t.Helper()
	run := &models.CrossSeedSearchRun{Status: models.CrossSeedSearchRunStatusRunning, StartedAt: time.Now().Add(-ago).UTC()}
	if len(names) == 1 {
		run.InstanceID = r.ids[names[0]]
	} else {
		for _, name := range names {
			run.Sources = append(run.Sources, models.SearchRunSource{InstanceID: r.ids[name], InstanceName: name, State: models.SearchSourcePending})
		}
	}
	run, err := r.store.CreateSearchRun(r.t.Context(), run)
	require.NoError(r.t, err)
	return run
}

func (r *combinedHistoryRig) run(ago time.Duration, names ...string) int64 {
	r.t.Helper()
	run := r.start(ago, names...)
	recorder := r.svc.libraryRunHistory(run)
	for i := range run.Sources {
		source := &run.Sources[i]
		source.State, source.TotalTorrents, source.Processed, source.TorrentsSkipped = models.SearchSourceCompleted, 2, 2, 1
		reason := runresult.Added
		if source.InstanceName == "TV" {
			reason, source.TorrentsFailed = runresult.DownloadFailed, 1
		} else {
			source.TorrentsWithCrossSeeds, source.CrossSeedsAdded = 1, 1
		}
		for _, outcome := range []runresult.Reason{reason, runresult.NoMatch} {
			recorder.Add(r.t.Context(), runhistory.Result{Reason: outcome, TorrentName: "Amber.Quay.S01E01.1080p.WEB-DL-KIRI", InstanceID: source.InstanceID, InstanceName: source.InstanceName})
		}
		run.TotalTorrents, run.Processed, run.CrossSeedsAdded = run.TotalTorrents+2, run.Processed+2, run.CrossSeedsAdded+source.CrossSeedsAdded
	}
	run.Status = models.CrossSeedSearchRunStatusSuccess
	require.NoError(r.t, r.store.UpdateSearchRun(r.t.Context(), run))
	recorder.Close(r.t.Context())
	return run.ID
}

func (r *combinedHistoryRig) remove(name string) {
	r.t.Helper()
	_, err := r.db.ExecContext(r.t.Context(), `DELETE FROM instances WHERE id = ?`, r.ids[name])
	require.NoError(r.t, err)
	require.NoError(r.t, r.history.Prune(r.t.Context(), runhistory.Library))
}

func (r *combinedHistoryRig) list(name string, filter models.CrossSeedRunFilter) (*LibraryRunList, map[int64]LibraryRun) {
	r.t.Helper()
	list, err := r.svc.ListSearchRuns(r.t.Context(), r.ids[name], filter, 100, 0)
	require.NoError(r.t, err)
	runs := map[int64]LibraryRun{}
	for _, run := range list.Runs {
		runs[run.ID] = run
	}
	return list, runs
}

func (r *combinedHistoryRig) requireWhole(run int64, skippedKept bool) {
	r.t.Helper()
	_, all := r.list("", models.CrossSeedRunFilterAll)
	require.Contains(r.t, all, run)
	require.Equal(r.t, runhistory.ClassCounts{Added: 1, Skipped: 2, Failed: 1}, all[run].Counts)
	require.Equal(r.t, [2]int{4, 1}, [2]int{all[run].Processed, all[run].CrossSeedsAdded})
	require.Len(r.t, all[run].Sources, 2)
	require.Equal(r.t, "Movies", all[run].Sources[0].InstanceName)
	require.Equal(r.t, map[string]int{"added": 1, "no_match": 1}, all[run].Sources[0].ReasonCounts)
	require.Equal(r.t, "TV", all[run].Sources[1].InstanceName)
	require.Equal(r.t, map[string]int{"download_failed": 1, "no_match": 1}, all[run].Sources[1].ReasonCounts)

	details := map[string]int{"Movies": 1, "TV": 1}
	if skippedKept {
		details = map[string]int{"Movies": 2, "TV": 2}
	}
	for name, id := range r.ids {
		page, err := r.svc.SearchRunResults(r.t.Context(), run, runhistory.Query{SourceID: id})
		require.NoError(r.t, err)
		require.Len(r.t, page.Results, details[name])
		require.Equal(r.t, skippedKept, page.SkippedKept)
		require.Equal(r.t, 1, page.ClassCounts.Skipped, "the counts stay after the details go")
	}
}

func (r *combinedHistoryRig) requireGone(run int64) {
	r.t.Helper()
	_, err := r.svc.SearchRunResults(r.t.Context(), run, runhistory.Query{})
	require.ErrorIs(r.t, err, ErrSearchRunNotFound)
	for _, query := range []string{
		`SELECT COUNT(*) FROM cross_seed_search_run_sources WHERE run_id = ?`,
		`SELECT COUNT(*) FROM cross_seed_search_run_source_counts WHERE run_id = ?`,
		`SELECT COUNT(*) FROM run_results WHERE run_kind = 'library' AND run_id = ?`,
		`SELECT COUNT(*) FROM run_result_counts WHERE run_kind = 'library' AND run_id = ?`,
	} {
		var left int
		require.NoError(r.t, r.db.QueryRowContext(r.t.Context(), query, run).Scan(&left))
		require.Zero(r.t, left, query)
	}
}

func TestLibraryScanHistory_RetentionSQLite(t *testing.T) {
	t.Parallel()
	checkCombinedRetention(t, testdb.NewMigratedSQLite(t, "combined-retention"))
}

func TestLibraryScanHistory_RetentionPostgresIntegration(t *testing.T) {
	t.Parallel()
	checkCombinedRetention(t, testdb.NewMigratedPostgres(t, "combined_retention"))
}

func checkCombinedRetention(t *testing.T, db *database.DB) {
	t.Helper()
	const day = 24 * time.Hour
	r := newCombinedHistoryRig(t, db)

	old := r.run(9*day, "Movies", "TV")
	for i := range 10 {
		r.run(8*day-time.Duration(i)*time.Hour, "Movies")
	}
	r.requireWhole(old, true)
	_, movies := r.list("Movies", models.CrossSeedRunFilterAll)
	require.Len(t, movies, 11, "the run stays whole for Movies too")

	for i := range 9 {
		r.run(8*day-time.Duration(i)*time.Hour, "TV")
	}
	r.requireWhole(old, true)
	r.run(7*day+time.Hour, "TV")
	r.requireGone(old)
	_, movies = r.list("Movies", models.CrossSeedRunFilterAll)
	require.Len(t, movies, 10)

	recent := r.run(3*day, "Movies", "TV")
	for i := range 10 {
		r.run(2*day-time.Duration(i)*time.Hour, "Movies")
	}
	r.requireWhole(recent, true)
	for i := range 10 {
		r.run(2*day-time.Duration(i)*time.Hour, "TV")
	}
	r.requireWhole(recent, false)

	latest := r.run(time.Hour, "Movies", "TV")
	for i, name := range []string{"TV", "Movies"} {
		r.remove(name)
		r.requireWhole(recent, false)
		r.requireWhole(latest, i == 0)
	}
	_, all := r.list("", models.CrossSeedRunFilterAll)
	require.Len(t, all, 2, "a run over one instance goes with it")

	_, err := db.ExecContext(t.Context(), `UPDATE cross_seed_search_runs SET started_at = ? WHERE id = ?`, time.Now().Add(-8*day).UTC(), recent)
	require.NoError(t, err)
	require.NoError(t, r.history.Prune(t.Context(), runhistory.Library))
	r.requireGone(recent)
	r.requireWhole(latest, false)
}

func TestLibraryScanHistory_SourceFilterSQLite(t *testing.T) {
	t.Parallel()
	checkSourceFilter(t, testdb.NewMigratedSQLite(t, "combined-filter"))
}

func TestLibraryScanHistory_SourceFilterPostgresIntegration(t *testing.T) {
	t.Parallel()
	checkSourceFilter(t, testdb.NewMigratedPostgres(t, "combined_filter"))
}

func checkSourceFilter(t *testing.T, db *database.DB) {
	t.Helper()
	r := newCombinedHistoryRig(t, db)
	r.run(8*24*time.Hour, "Movies", "TV")
	single := r.run(3*time.Hour, "Movies")
	combined := r.run(2*time.Hour, "Movies", "TV")
	tvOnly := r.run(time.Hour, "TV")

	for _, tt := range []struct {
		name          string
		counts        models.CrossSeedRunFilterCounts
		added, failed int
		last          int64
	}{
		{name: "", counts: models.CrossSeedRunFilterCounts{All: 4, Added: 2, Failed: 2}, added: 1, failed: 1, last: tvOnly},
		{name: "Movies", counts: models.CrossSeedRunFilterCounts{All: 3, Added: 2}, added: 1, last: combined},
		{name: "TV", counts: models.CrossSeedRunFilterCounts{All: 3, Failed: 2}, failed: 1, last: tvOnly},
	} {
		list, _ := r.list(tt.name, models.CrossSeedRunFilterAll)
		require.Equal(t, tt.counts, list.FilterCounts, tt.name)
		require.Equal(t, [2]int{tt.added, tt.failed}, [2]int{list.Summary.Added7Days, list.Summary.Failed7Days}, tt.name)
		require.Equal(t, tt.last, list.Summary.LastRun.ID)
		for filter, want := range map[models.CrossSeedRunFilter]int{models.CrossSeedRunFilterAdded: tt.counts.Added, models.CrossSeedRunFilterFailed: tt.counts.Failed} {
			_, runs := r.list(tt.name, filter)
			require.Len(t, runs, want, "%s %s", tt.name, filter)
		}
	}
	_, err := r.svc.SearchRunResults(t.Context(), single, runhistory.Query{SourceID: r.ids["TV"]})
	require.ErrorIs(t, err, ErrSearchRunNotFound, "TV took no part in the run")

	saved := r.start(time.Minute, "Movies", "TV")
	saved.Sources[0].State = models.SearchSourceCompleted
	require.NoError(t, r.store.UpdateSearchRunProgress(t.Context(), saved))
	recorder := r.svc.libraryRunHistory(saved)
	t.Cleanup(func() { recorder.Close(context.Background()) })
	batch := slices.Repeat([]runhistory.Result{{Reason: runresult.DownloadFailed, InstanceID: r.ids["Movies"]}, {Reason: runresult.PauseFailed, InstanceID: r.ids["Movies"]}}, 50)
	recorder.Add(t.Context(), batch...)
	_, err = r.store.MarkInterruptedSearchRuns(t.Context(), time.Now(), "qui stopped before it saved anything else")
	require.NoError(t, err)
	for name, want := range map[string]struct{ failedRuns, failed7Days int }{"": {3, 1 + len(batch)}, "Movies": {1, len(batch)}, "TV": {3, 1}} {
		list, _ := r.list(name, models.CrossSeedRunFilterFailed)
		require.Len(t, list.Runs, want.failedRuns, name)
		require.Equal(t, want.failedRuns, list.FilterCounts.Failed, name)
		require.Equal(t, want.failed7Days, list.Summary.Failed7Days, name)
	}
	page, err := r.svc.SearchRunResults(t.Context(), saved.ID, runhistory.Query{SourceID: r.ids["Movies"]})
	require.NoError(t, err)
	require.Equal(t, len(batch), page.Total)
}

type sourceStatementDB struct {
	dbinterface.Querier
	seen *atomic.Int32
}

func (db sourceStatementDB) note(query string) {
	if strings.Contains(query, "cross_seed_search_run_source") {
		db.seen.Add(1)
	}
}

func (db sourceStatementDB) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	db.note(query)
	return db.Querier.QueryContext(ctx, query, args...)
}

func (db sourceStatementDB) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	db.note(query)
	return db.Querier.ExecContext(ctx, query, args...)
}

func (db sourceStatementDB) QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row {
	db.note(query)
	return db.Querier.QueryRowContext(ctx, query, args...)
}

type sourceStatementTx struct {
	dbinterface.TxQuerier
	db sourceStatementDB
}

func (db sourceStatementDB) BeginTx(ctx context.Context, opts *sql.TxOptions) (dbinterface.TxQuerier, error) {
	tx, err := db.Querier.BeginTx(ctx, opts)
	return sourceStatementTx{TxQuerier: tx, db: db}, err
}

func (tx sourceStatementTx) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	tx.db.note(query)
	return tx.TxQuerier.ExecContext(ctx, query, args...)
}

func (tx sourceStatementTx) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	tx.db.note(query)
	return tx.TxQuerier.QueryContext(ctx, query, args...)
}

func TestLibraryScanHistory_RunsNoSourceStatementWhileTheFeatureIsOff(t *testing.T) {
	r := newClientsRig(t, "Movies", "TV")
	r.hold("Movies", "Movie1")
	r.hold("TV", "Show1")
	combined := r.scan("Movies", "TV")
	watched := sourceStatementDB{Querier: r.db, seen: new(atomic.Int32)}
	store, err := models.NewCrossSeedStore(watched, make([]byte, 32))
	require.NoError(t, err)
	r.parts.CrossSeedStore, r.parts.Settings, r.parts.RunHistory = store, store, runhistory.New(watched, nil)
	r.start()
	r.stopRunAtEnd(t)

	r.hold("TV", "Show2")
	_, err = r.svc.startScheduledScan(t.Context(), r.settings, r.selection("TV"))
	require.NoError(t, err)
	r.waitRunEnd(t)
	list, err := r.svc.ListSearchRuns(t.Context(), r.clients["TV"].id, models.CrossSeedRunFilterAll, 10, 0)
	require.NoError(t, err)
	require.Len(t, list.Runs, 1, "a run over several instances is out of sight")
	require.Equal(t, runhistory.ClassCounts{Added: 1}, list.Runs[0].Counts)
	page, err := r.svc.SearchRunResults(t.Context(), list.Runs[0].ID, runhistory.Query{})
	require.NoError(t, err)
	require.Len(t, page.Results, 1)
	_, err = r.svc.SearchRunResults(t.Context(), combined.run.ID, runhistory.Query{})
	require.ErrorIs(t, err, ErrSearchRunNotFound)
	require.Equal(t, int32(1), watched.seen.Load(), "only the prune after a run looks at the sources")

	r.start(string(experimental.MultiInstanceLibraryScan))
	r.stopRunAtEnd(t)
	watched.seen.Store(0)
	r.hold("Movies", "Movie3")
	require.Contains(t, r.scan("Movies", "TV").searched, "Movie3")
	list, err = r.svc.ListSearchRuns(t.Context(), r.clients["TV"].id, models.CrossSeedRunFilterAll, 10, 0)
	require.NoError(t, err)
	require.Len(t, list.Runs, 3)
	require.Greater(t, watched.seen.Load(), int32(5), "the same watch sees a run over two instances")
}
