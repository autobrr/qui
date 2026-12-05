// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package database

import (
	"context"
	"database/sql"
	"io/fs"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestRunResultsMigrationSQLite(t *testing.T) {
	t.Parallel()

	conn, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "test.db"))
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, conn.Close()) })
	checkRunResultsMigration(t.Context(), t, conn, migrationsFS, "migrations/145_add_run_results.sql")
}

func TestRunResultsMigrationPostgresIntegration(t *testing.T) {
	t.Parallel()

	ctx, dsn := openPostgresTestSchema(t)
	conn, err := sql.Open("pgx", dsn)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, conn.Close()) })
	checkRunResultsMigration(ctx, t, conn, postgresMigrationsFS, "postgres_migrations/145_add_run_results.sql")
}

func checkRunResultsMigration(ctx context.Context, t *testing.T, conn *sql.DB, fsys fs.ReadFileFS, migration string) {
	t.Helper()

	const legacySchema = `
		CREATE TABLE cross_seed_runs (
			id INTEGER PRIMARY KEY,
			triggered_by TEXT NOT NULL,
			mode TEXT NOT NULL,
			status TEXT NOT NULL,
			started_at TIMESTAMP NOT NULL,
			total_feed_items INTEGER NOT NULL DEFAULT 0,
			cross_seeds_added INTEGER NOT NULL DEFAULT 0,
			candidates_failed INTEGER NOT NULL DEFAULT 0,
			candidates_skipped INTEGER NOT NULL DEFAULT 0,
			results_json TEXT
		);
		INSERT INTO cross_seed_runs (id, triggered_by, mode, status, started_at, total_feed_items, cross_seeds_added, candidates_failed, candidates_skipped, results_json)
		VALUES (7, 'scheduler', 'auto', 'partial', '2026-12-01 10:00:00', 1281, 2, 1, 1278, '[{"title":"Show.S01E01.1080p.WEB-DL-GRP","status":"no_match"}]');
	`
	_, err := conn.ExecContext(ctx, legacySchema)
	require.NoError(t, err)
	body, err := fsys.ReadFile(migration)
	require.NoError(t, err)
	_, err = conn.ExecContext(ctx, string(body))
	require.NoError(t, err)

	var feedItems, added, failed, skipped int
	var dryRun, resultsKept bool
	require.NoError(t, conn.QueryRowContext(ctx, `
		SELECT total_feed_items, cross_seeds_added, candidates_failed, candidates_skipped, dry_run, results_kept
		FROM cross_seed_runs WHERE id = 7`).Scan(&feedItems, &added, &failed, &skipped, &dryRun, &resultsKept))
	require.Equal(t, [4]int{1281, 2, 1, 1278}, [4]int{feedItems, added, failed, skipped}, "a run from before the upgrade keeps its counters")
	require.False(t, dryRun)
	require.False(t, resultsKept, "a run from before the upgrade says that its results were not kept")

	_, err = conn.ExecContext(ctx, `SELECT results_json FROM cross_seed_runs`)
	require.Error(t, err, "the results_json column is gone")

	var resultRows, countRows int
	require.NoError(t, conn.QueryRowContext(ctx, `SELECT COUNT(*) FROM run_results`).Scan(&resultRows))
	require.NoError(t, conn.QueryRowContext(ctx, `SELECT COUNT(*) FROM run_result_counts`).Scan(&countRows))
	require.Zero(t, resultRows, "the old results are not converted")
	require.Zero(t, countRows)
}
