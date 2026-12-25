// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestSearchRunSourcesSQLite(t *testing.T) {
	t.Parallel()
	checkSearchRunSources(t, testdb.NewMigratedSQLite(t, "search-run-sources"))
}

func TestSearchRunSourcesPostgresIntegration(t *testing.T) {
	t.Parallel()
	checkSearchRunSources(t, testdb.NewMigratedPostgres(t, "search_run_sources"))
}

func checkSearchRunSources(t *testing.T, db *database.DB) {
	t.Helper()
	ctx := t.Context()
	store, err := models.NewCrossSeedStore(db, make([]byte, 32))
	require.NoError(t, err)
	create := func(status models.CrossSeedSearchRunStatus, movies, tv models.SearchSourceState) *models.CrossSeedSearchRun {
		t.Helper()
		run, err := store.CreateSearchRun(ctx, &models.CrossSeedSearchRun{
			Status: status, StartedAt: time.Now().UTC(),
			Sources: []models.SearchRunSource{{InstanceID: 1, InstanceName: "Movies", State: movies}, {InstanceID: 2, InstanceName: "TV", State: tv}},
		})
		require.NoError(t, err)
		return run
	}

	_, err = store.CreateSearchRun(ctx, &models.CrossSeedSearchRun{InstanceID: 1, Sources: []models.SearchRunSource{{InstanceID: 1}}})
	require.Error(t, err)
	_, err = store.CreateSearchRun(ctx, &models.CrossSeedSearchRun{})
	require.Error(t, err)

	saved := create(models.CrossSeedSearchRunStatusRunning, models.SearchSourcePending, models.SearchSourcePending)
	saved.Sources[1] = models.SearchRunSource{
		InstanceID: 2, InstanceName: "TV", State: models.SearchSourceInterrupted, ReasonCounts: map[string]int{},
		TotalTorrents: 9, Processed: 6, TorrentsWithCrossSeeds: 1, CrossSeedsAdded: 2, TorrentsFailed: 3, TorrentsSkipped: 2, WaitingTorrents: 4,
		CrossSeedInstanceID: 3, CrossSeedInstanceName: "Seeds", UnavailableInstanceID: 4, UnavailableInstanceName: "Extra", UnavailableCause: "connection refused",
		GazelleSummary: []models.CrossSeedGazelleSiteSummary{{Site: "orpheus.network", Name: "Orpheus", Asked: 3, NotAsked: map[string]int{"already_seeded": 1}}},
	}
	want := saved.Sources
	for _, save := range []func() error{
		func() error { return store.UpdateSearchRunProgress(ctx, saved) },
		func() error { return store.UpdateSearchRun(ctx, saved) },
	} {
		want[1].Processed++
		require.NoError(t, save())
		read, err := store.GetSearchRun(ctx, saved.ID)
		require.NoError(t, err)
		require.Zero(t, read.InstanceID)
		require.Equal(t, want, read.Sources)
	}
	saved.Status = models.CrossSeedSearchRunStatusCanceled
	require.NoError(t, store.UpdateSearchRun(ctx, saved))

	partial := create(models.CrossSeedSearchRunStatusPartial, models.SearchSourceUnavailable, models.SearchSourceCompleted)
	failed := create(models.CrossSeedSearchRunStatusFailed, models.SearchSourceInterrupted, models.SearchSourceUnavailable)
	for instanceID, wantFailed := range map[int][]int64{0: {failed.ID, partial.ID}, 1: {failed.ID, partial.ID}, 2: {failed.ID}, 3: nil} {
		runs, err := store.ListSearchRuns(ctx, models.SearchRunScope{InstanceID: instanceID, Combined: true}, models.CrossSeedRunFilterFailed, 10, 0)
		require.NoError(t, err)
		ids := make([]int64, 0, len(runs))
		for _, run := range runs {
			ids = append(ids, run.ID)
			require.Len(t, run.Sources, 2)
		}
		require.ElementsMatch(t, wantFailed, ids, "instance %d: a source fails by its own state", instanceID)
	}

	untouched := create(models.CrossSeedSearchRunStatusRunning, models.SearchSourcePending, models.SearchSourceSearching)
	begun := create(models.CrossSeedSearchRunStatusRunning, models.SearchSourceCompleted, models.SearchSourceSearching)
	ended, err := store.MarkInterruptedSearchRuns(ctx, time.Now().UTC(), "qui stopped")
	require.NoError(t, err)
	require.Equal(t, int64(2), ended)
	for _, tt := range []struct {
		id         int64
		status     models.CrossSeedSearchRunStatus
		movies, tv models.SearchSourceState
	}{
		{id: untouched.ID, status: models.CrossSeedSearchRunStatusFailed, movies: models.SearchSourceStopped, tv: models.SearchSourceStopped},
		{id: begun.ID, status: models.CrossSeedSearchRunStatusPartial, movies: models.SearchSourceCompleted, tv: models.SearchSourceStopped},
		{id: partial.ID, status: models.CrossSeedSearchRunStatusPartial, movies: models.SearchSourceUnavailable, tv: models.SearchSourceCompleted},
	} {
		run, err := store.GetSearchRun(ctx, tt.id)
		require.NoError(t, err)
		require.Equal(t, tt.status, run.Status)
		require.Equal(t, [2]models.SearchSourceState{tt.movies, tt.tv}, [2]models.SearchSourceState{run.Sources[0].State, run.Sources[1].State})
	}

	_, err = db.ExecContext(ctx, `DROP TABLE cross_seed_search_run_sources`)
	require.NoError(t, err)
	var before, after int
	require.NoError(t, db.QueryRowContext(ctx, `SELECT COUNT(*) FROM cross_seed_search_runs`).Scan(&before))
	_, err = store.CreateSearchRun(ctx, &models.CrossSeedSearchRun{Sources: []models.SearchRunSource{{InstanceID: 1}}})
	require.Error(t, err)
	require.NoError(t, db.QueryRowContext(ctx, `SELECT COUNT(*) FROM cross_seed_search_runs`).Scan(&after))
	require.Equal(t, before, after, "a run whose sources are not saved leaves nothing")
}
