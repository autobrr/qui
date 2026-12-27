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

const libraryInstanceSelectionMigration = "156_add_library_scan_instance_selection.sql"

func TestLibraryScanInstanceSelectionMigrationSQLite(t *testing.T) {
	t.Parallel()

	conn, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "test.db"))
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, conn.Close()) })
	checkLibraryScanInstanceSelectionMigration(t.Context(), t, conn, migrationsFS, "migrations/"+libraryInstanceSelectionMigration)
}

func TestLibraryScanInstanceSelectionMigrationPostgresIntegration(t *testing.T) {
	t.Parallel()

	ctx, dsn := openPostgresTestSchema(t)
	conn, err := sql.Open("pgx", dsn)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, conn.Close()) })
	checkLibraryScanInstanceSelectionMigration(ctx, t, conn, postgresMigrationsFS, "postgres_migrations/"+libraryInstanceSelectionMigration)
}

type librarySelectionRow struct {
	instanceID   sql.NullInt64
	instanceIDs  string
	categories   string
	gazelleSites string
	enabled      bool
	maxSearches  int
	lastRun      sql.NullTime
}

func checkLibraryScanInstanceSelectionMigration(ctx context.Context, t *testing.T, conn *sql.DB, fsys fs.ReadFileFS, migration string) {
	t.Helper()

	_, err := conn.ExecContext(ctx, `
		CREATE TABLE cross_seed_search_settings (
			id INTEGER PRIMARY KEY,
			instance_id INTEGER,
			categories TEXT NOT NULL DEFAULT '[]',
			gazelle_sites TEXT NOT NULL DEFAULT '[]',
			schedule_enabled INTEGER NOT NULL DEFAULT 0,
			schedule_max_searches INTEGER NOT NULL DEFAULT 400,
			last_scheduled_run_at TIMESTAMP
		);
		INSERT INTO cross_seed_search_settings (id, instance_id, categories, gazelle_sites, schedule_enabled, schedule_max_searches, last_scheduled_run_at) VALUES
			(1, 12, '["movies"]', '["redacted.sh"]', 1, 25, '2026-12-01 08:30:00'),
			(2, NULL, '["tv"]', '[]', 1, 400, NULL);
	`)
	require.NoError(t, err)
	read := func(columns string) map[int]librarySelectionRow {
		t.Helper()
		rows, err := conn.QueryContext(ctx, `SELECT id, instance_id, categories, gazelle_sites, schedule_enabled, schedule_max_searches, last_scheduled_run_at`+columns+` FROM cross_seed_search_settings`)
		require.NoError(t, err)
		defer rows.Close()
		got := map[int]librarySelectionRow{}
		for rows.Next() {
			var id int
			var row librarySelectionRow
			dest := []any{&id, &row.instanceID, &row.categories, &row.gazelleSites, &row.enabled, &row.maxSearches, &row.lastRun}
			if columns != "" {
				dest = append(dest, &row.instanceIDs)
			}
			require.NoError(t, rows.Scan(dest...))
			got[id] = row
		}
		require.NoError(t, rows.Err())
		return got
	}
	want := read("")
	require.True(t, want[1].lastRun.Valid)

	body, err := fsys.ReadFile(migration)
	require.NoError(t, err)
	_, err = conn.ExecContext(ctx, string(body))
	require.NoError(t, err)

	for id, instanceIDs := range map[int]string{1: `[12]`, 2: `[]`} {
		row := want[id]
		row.instanceIDs = instanceIDs
		want[id] = row
	}
	require.Equal(t, want, read(", instance_ids"), "the filters, the site pick, the schedule and its clock stay")
}
