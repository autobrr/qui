// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/notifications"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestLibraryScanHistory_KeepsASettledSourceBeforeTheNextOneSearches(t *testing.T) {
	const results, sources = "INSERT INTO run_results", "INSERT INTO cross_seed_search_run_sources"
	for name, tt := range map[string]struct {
		save   string
		lost   int32
		more   []string
		movies models.SearchSourceState
		kept   int
	}{
		"every save works":                         {movies: models.SearchSourceCompleted, kept: 1},
		"one save of its results is lost":          {save: results, lost: 1, movies: models.SearchSourceCompleted, kept: 1},
		"one save of its state is lost":            {save: sources, lost: 1, movies: models.SearchSourceCompleted, kept: 1},
		"one save is lost before its last torrent": {save: results, lost: 1, more: []string{"Movie2"}, movies: models.SearchSourceSearching, kept: 1},
		"no save of its results works so far":      {save: results, lost: math.MaxInt32, movies: models.SearchSourceSearching},
	} {
		t.Run(name, func(t *testing.T) {
			r := newClientsRig(t, "Movies", "Empty", "TV")
			r.hold("Movies", "Movie1")
			r.hold("TV", "Show1")
			r.hold("Movies", tt.more...)
			var losing atomic.Int32
			db := sourceStatementDB{Querier: r.db, seen: new(atomic.Int32), lose: func(query string) error {
				if strings.Contains(query, tt.save) && losing.Load() > 0 {
					losing.Add(-1)
					return errors.New("database is locked")
				}
				return nil
			}}
			store, err := models.NewCrossSeedStore(db, make([]byte, 32))
			require.NoError(t, err)
			r.parts.CrossSeedStore, r.parts.Settings, r.parts.RunHistory = store, store, runhistory.New(db, nil)
			r.start(string(experimental.MultiInstanceLibraryScan))
			r.stopRunAtEnd(t)
			stored := map[string][]models.SearchRunSource{}
			kept := map[string]int{}
			look := func(at string) {
				list, err := r.svc.ListSearchRuns(context.Background(), 0, models.CrossSeedRunFilterAll, 1, 0)
				if err != nil || len(list.Runs) == 0 {
					return
				}
				page, err := r.svc.SearchRunResults(context.Background(), list.Runs[0].ID, runhistory.Query{SourceID: r.clients["Movies"].id})
				if err != nil {
					return
				}
				stored[at], kept[at] = list.Runs[0].Sources, page.Total
			}
			r.sync.reading = func(instanceID int) error {
				if instanceID == r.clients["TV"].id && stored["reading TV"] == nil {
					look("reading TV")
				}
				return nil
			}
			r.site.during("Movie1", func() {
				look("Movie1")
				losing.Store(tt.lost)
			})
			r.site.during("Show1", func() {
				look("Show1")
				losing.Store(0)
			})

			end := r.scan("Movies", "Empty", "TV")

			require.Equal(t, models.SearchSourceNoMatches, stored["reading TV"][1].State, "stored before the next library is read")
			require.True(t, stored["Movie1"][0].State.Open(), "its last torrent is not done yet")
			require.Equal(t, tt.movies, stored["Show1"][0].State)
			require.Equal(t, tt.kept, kept["Show1"], "a stored end has its results")
			require.True(t, stored["Show1"][2].State.Open())
			require.Equal(t, models.SearchSourceCompleted, end.states()["Movies"])
		})
	}
}

func (r *clientsRig) refuse(table, client string) (allow func()) {
	r.t.Helper()
	run := func(query string) {
		if _, err := r.db.ExecContext(context.Background(), query); err != nil {
			r.t.Error(err)
		}
	}
	id := r.clients[client].id
	if r.db.Dialect() != string(database.DialectPostgres) {
		run(fmt.Sprintf(`CREATE TRIGGER refuse BEFORE INSERT ON %s WHEN NEW.instance_id = %d BEGIN SELECT RAISE(ABORT, 'refused'); END`, table, id))
		return func() { run(`DROP TRIGGER refuse`) }
	}
	run(`CREATE OR REPLACE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$`)
	run(fmt.Sprintf(`CREATE TRIGGER refuse BEFORE INSERT ON %s FOR EACH ROW WHEN (NEW.instance_id = %d) EXECUTE FUNCTION refuse()`, table, id))
	return func() { run(`DROP TRIGGER refuse ON ` + table) }
}

type sourceHistory struct {
	state                        models.SearchSourceState
	added, results, inAdded, bad int
}

func (r *clientsRig) historyOf(client string) sourceHistory {
	r.t.Helper()
	id := r.clients[client].id
	list, err := r.svc.ListSearchRuns(context.Background(), id, models.CrossSeedRunFilterAll, 1, 0)
	if err != nil || len(list.Runs) == 0 {
		r.t.Errorf("no run of %s: %v", client, err)
		return sourceHistory{}
	}
	page, err := r.svc.SearchRunResults(context.Background(), list.Runs[0].ID, runhistory.Query{SourceID: id})
	if err != nil {
		r.t.Error(err)
		return sourceHistory{}
	}
	at := slices.IndexFunc(list.Runs[0].Sources, func(source models.SearchRunSource) bool { return source.InstanceID == id })
	source := list.Runs[0].Sources[at]
	return sourceHistory{source.State, source.CrossSeedsAdded, page.Total, list.FilterCounts.Added, list.FilterCounts.Failed}
}

func TestLibraryScanHistory_SavesResultsOnlyWithTheirSourceSQLite(t *testing.T) {
	t.Parallel()
	checkRefusedSource(t, testdb.NewMigratedSQLite(t, "refused-source"))
}

func TestLibraryScanHistory_SavesResultsOnlyWithTheirSourcePostgresIntegration(t *testing.T) {
	t.Parallel()
	checkRefusedSource(t, testdb.NewMigratedPostgres(t, "refused_source"))
}

func checkRefusedSource(t *testing.T, db *database.DB) {
	t.Helper()
	r := newClientsRigOn(t, db, "Movies", "TV")
	r.hold("Movies", "Movie1")
	r.hold("TV", "Show1")
	var allow func()
	var refused sourceHistory
	r.site.during("Movie1", func() { allow = r.refuse("cross_seed_search_run_sources", "Movies") })
	r.site.during("Show1", func() {
		refused = r.historyOf("Movies")
		allow()
	})

	r.scan("Movies", "TV")

	require.Equal(t, sourceHistory{state: models.SearchSourceSearching}, refused, "a crash here leaves no result that the totals miss")
	require.Equal(t, sourceHistory{state: models.SearchSourceCompleted, added: 1, results: 1, inAdded: 1}, r.historyOf("Movies"), "the next save keeps what the refused one had")
}

func TestLibraryScanHistory_ARunThatLosesResultsIsNoSuccessSQLite(t *testing.T) {
	t.Parallel()
	checkLostResults(t, func(t *testing.T) *database.DB { t.Helper(); return testdb.NewMigratedSQLite(t, "lost-results") })
}

func TestLibraryScanHistory_ARunThatLosesResultsIsNoSuccessPostgresIntegration(t *testing.T) {
	t.Parallel()
	checkLostResults(t, func(t *testing.T) *database.DB { t.Helper(); return testdb.NewMigratedPostgres(t, "lost_results") })
}

func checkLostResults(t *testing.T, open func(t *testing.T) *database.DB) {
	t.Helper()
	const counts, sources = "cross_seed_search_run_source_counts", "cross_seed_search_run_sources"
	kept := sourceHistory{state: models.SearchSourceCompleted, added: 1, results: 1, inAdded: 1}
	lost := sourceHistory{state: models.SearchSourceStopped, bad: 1}
	canceled := sourceHistory{state: models.SearchSourceStopped}
	for name, tt := range map[string]struct {
		table, client, label string
		cancel               bool
		saved, status        models.CrossSeedSearchRunStatus
		added                int
		movies, tv           sourceHistory
		problem              string
	}{
		"the results of TV are refused": {
			table: counts, client: "TV", label: "Show1", added: 1, movies: kept, tv: lost,
			saved: models.CrossSeedSearchRunStatusPartial, status: models.CrossSeedSearchRunStatusPartial,
			problem: "failed to save the last results of TV",
		},
		"the results and the end of TV are refused": {
			table: sources, client: "TV", label: "Show1", added: 1, movies: kept, tv: lost,
			saved: models.CrossSeedSearchRunStatusRunning, status: models.CrossSeedSearchRunStatusPartial,
			problem: "failed to save the last results of TV; failed to save the end of the run",
		},
		"the first results are refused": {
			table: counts, client: "Movies", label: "Movie1", movies: lost, tv: lost,
			saved: models.CrossSeedSearchRunStatusFailed, status: models.CrossSeedSearchRunStatusFailed,
			problem: "failed to save the last results of Movies, TV",
		},
		"the first results are refused and the run is canceled": {
			table: counts, client: "Movies", label: "Movie1", cancel: true, movies: canceled, tv: canceled,
			saved: models.CrossSeedSearchRunStatusCanceled, status: models.CrossSeedSearchRunStatusCanceled,
			problem: "search run canceled; failed to save the last results of Movies",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newClientsRigOn(t, open(t), "Movies", "TV")
			r.hold("Movies", "Movie1")
			r.hold("TV", "Show1")
			if tt.cancel {
				r.site.during("Show1", r.svc.CancelSearchRun)
			}
			r.site.during(tt.label, func() { r.refuse(tt.table, tt.client) })
			_, err := r.svc.startScheduledScan(t.Context(), r.settings, r.selection("Movies", "TV"))
			require.NoError(t, err)
			r.waitRunEnd(t)

			require.Equal(t, tt.saved, r.runs(t)[0].Status, "saved before a restart")
			r.svc.ReconcileInterruptedRuns(t.Context())

			run := r.runs(t)[0]
			require.Equal(t, tt.status, run.Status)
			require.Equal(t, [2]int{tt.added, tt.added}, [2]int{run.Processed, run.CrossSeedsAdded})
			require.Equal(t, tt.movies, r.historyOf("Movies"))
			require.Equal(t, tt.tv, r.historyOf("TV"))
			events := r.notifier.Events()
			require.Len(t, events, 1)
			require.Equal(t, notifications.EventCrossSeedSearchFailed, events[0].Type)
			require.Equal(t, tt.problem, events[0].ErrorMessage)
		})
	}
}
