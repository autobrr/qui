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

func TestLibraryRunHistoryMigrationSQLite(t *testing.T) {
	t.Parallel()

	conn, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "test.db"))
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, conn.Close()) })
	checkLibraryRunHistoryMigration(t.Context(), t, conn, migrationsFS, "migrations/146_library_runs_join_run_history.sql")
}

func TestLibraryRunHistoryMigrationPostgresIntegration(t *testing.T) {
	t.Parallel()

	ctx, dsn := openPostgresTestSchema(t)
	conn, err := sql.Open("pgx", dsn)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, conn.Close()) })
	checkLibraryRunHistoryMigration(ctx, t, conn, postgresMigrationsFS, "postgres_migrations/146_library_runs_join_run_history.sql")
}

func checkLibraryRunHistoryMigration(ctx context.Context, t *testing.T, conn *sql.DB, fsys fs.ReadFileFS, migration string) {
	t.Helper()

	const legacySchema = `
		CREATE TABLE cross_seed_search_runs (
			id INTEGER PRIMARY KEY,
			instance_id INTEGER NOT NULL,
			status TEXT NOT NULL,
			started_at TIMESTAMP NOT NULL,
			total_torrents INTEGER NOT NULL DEFAULT 0,
			processed INTEGER NOT NULL DEFAULT 0,
			cross_seeds_added INTEGER NOT NULL DEFAULT 0,
			torrents_failed INTEGER NOT NULL DEFAULT 0,
			torrents_skipped INTEGER NOT NULL DEFAULT 0,
			results_json TEXT
		);
		INSERT INTO cross_seed_search_runs (id, instance_id, status, started_at, total_torrents, processed, cross_seeds_added, torrents_failed, torrents_skipped, results_json)
		VALUES (4, 1, 'success', '2026-12-01 10:00:00', 1200, 240, 3, 2, 235, '[{"torrentName":"Show.S01E01.1080p.WEB-DL-GRP","status":"skipped","message":"no matches returned"}]');
	`
	_, err := conn.ExecContext(ctx, legacySchema)
	require.NoError(t, err)
	body, err := fsys.ReadFile(migration)
	require.NoError(t, err)
	_, err = conn.ExecContext(ctx, string(body))
	require.NoError(t, err)

	var total, processed, added, failed, skipped, resultsFailed int
	var resultsKept bool
	require.NoError(t, conn.QueryRowContext(ctx, `
		SELECT total_torrents, processed, cross_seeds_added, torrents_failed, torrents_skipped, results_failed, results_kept
		FROM cross_seed_search_runs WHERE id = 4`).Scan(&total, &processed, &added, &failed, &skipped, &resultsFailed, &resultsKept))
	require.Equal(t, [5]int{1200, 240, 3, 2, 235}, [5]int{total, processed, added, failed, skipped}, "a run from before the upgrade keeps its counters")
	require.Equal(t, 2, resultsFailed, "a run from before the upgrade still counts under the Failed filter")
	require.False(t, resultsKept, "a run from before the upgrade says that its results were not kept")

	_, err = conn.ExecContext(ctx, `SELECT results_json FROM cross_seed_search_runs`)
	require.Error(t, err, "the results_json column is gone")
}
