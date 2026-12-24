// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestCrossSeedStore_LibraryScanTurns(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "library-scan-turns")
	_, err := db.ExecContext(t.Context(), `
		CREATE TRIGGER unreadable_search_run AFTER INSERT ON cross_seed_search_runs WHEN NEW.message = 'unreadable'
		BEGIN UPDATE cross_seed_search_runs SET filters_json = '{' WHERE id = NEW.id; END`)
	require.NoError(t, err)
	checkLibraryScanTurns(t, db)
}

func TestCrossSeedStore_LibraryScanTurnsPostgresIntegration(t *testing.T) {
	db := testdb.NewMigratedPostgres(t, "library-scan-turns")
	_, err := db.ExecContext(t.Context(), `
		CREATE FUNCTION break_search_run() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN UPDATE cross_seed_search_runs SET filters_json = '{' WHERE id = NEW.id; RETURN NULL; END $$`)
	require.NoError(t, err)
	_, err = db.ExecContext(t.Context(), `
		CREATE TRIGGER unreadable_search_run AFTER INSERT ON cross_seed_search_runs
		FOR EACH ROW WHEN (NEW.message = 'unreadable') EXECUTE FUNCTION break_search_run()`)
	require.NoError(t, err)
	checkLibraryScanTurns(t, db)
}

func checkLibraryScanTurns(t *testing.T, db *database.DB) {
	t.Helper()
	ctx := t.Context()
	store, err := models.NewCrossSeedStore(db, make([]byte, 32))
	require.NoError(t, err)
	instances, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	instance, err := instances.Create(ctx, "Movies", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)

	turns, err := store.LibraryScanTurns(ctx)
	require.NoError(t, err)
	require.Empty(t, turns)

	require.NoError(t, store.SaveLibraryScanTurn(ctx, models.LibraryScanFirstSearches, instance.ID))
	require.NoError(t, store.SaveLibraryScanTurn(ctx, models.LibraryScanRepeats, 7))
	require.NoError(t, store.SaveLibraryScanTurn(ctx, models.LibraryScanRepeats, 9))
	want := map[models.LibraryScanQueue]int{models.LibraryScanFirstSearches: instance.ID, models.LibraryScanRepeats: 9}
	turns, err = store.LibraryScanTurns(ctx)
	require.NoError(t, err)
	require.Equal(t, want, turns, "each queue keeps its own position")

	started := time.Date(2026, 12, 24, 8, 30, 0, 0, time.UTC)
	run, err := store.CreateScheduledSearchRun(ctx, &models.CrossSeedSearchRun{
		InstanceID: instance.ID, Kind: models.CrossSeedSearchRunKindScheduled, Status: models.CrossSeedSearchRunStatusRunning, StartedAt: started,
	})
	require.NoError(t, err)
	require.Equal(t, instance.ID, run.InstanceID)
	last, found, err := store.LastScheduledSearchRun(ctx)
	require.NoError(t, err)
	require.True(t, found)
	require.True(t, started.Equal(last), "got %s", last)

	_, err = store.CreateScheduledSearchRun(ctx, &models.CrossSeedSearchRun{
		InstanceID: instance.ID, Kind: models.CrossSeedSearchRunKindScheduled, Status: models.CrossSeedSearchRunStatusRunning,
		StartedAt: started.Add(time.Hour), Message: new("unreadable"),
	})
	require.ErrorContains(t, err, "decode filters")
	last, _, err = store.LastScheduledSearchRun(ctx)
	require.NoError(t, err)
	assert.True(t, started.Equal(last), "a run that qui cannot read back leaves the clock alone, got %s", last)
	var runs int
	require.NoError(t, db.QueryRowContext(ctx, `SELECT COUNT(*) FROM cross_seed_search_runs`).Scan(&runs))
	assert.Equal(t, 1, runs, "a run that qui cannot read back is not kept")

	require.NoError(t, instances.Delete(ctx, instance.ID))
	turns, err = store.LibraryScanTurns(ctx)
	require.NoError(t, err)
	require.Equal(t, want, turns, "a deleted instance keeps its place in the order")
}
