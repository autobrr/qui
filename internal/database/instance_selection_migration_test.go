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

func TestInstanceSelectionMigrationSQLite(t *testing.T) {
	t.Parallel()

	conn, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "test.db"))
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, conn.Close()) })
	checkInstanceSelectionMigration(t.Context(), t, conn, migrationsFS, "migrations/151_add_instance_selection.sql")
}

func TestInstanceSelectionMigrationPostgresIntegration(t *testing.T) {
	t.Parallel()

	ctx, dsn := openPostgresTestSchema(t)
	conn, err := sql.Open("pgx", dsn)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, conn.Close()) })
	checkInstanceSelectionMigration(ctx, t, conn, postgresMigrationsFS, "postgres_migrations/151_add_instance_selection.sql")
	_, err = conn.ExecContext(ctx, "INSERT INTO instances (id) VALUES (3), (4); INSERT INTO instances (id, selection_key) VALUES (5, 'original')")
	require.NoError(t, err)
	var imported int
	require.NoError(t, conn.QueryRowContext(ctx, "SELECT COUNT(DISTINCT selection_key) FROM instances WHERE selection_key <> ''").Scan(&imported))
	require.Equal(t, 5, imported)
	var key string
	require.NoError(t, conn.QueryRowContext(ctx, "SELECT selection_key FROM instances WHERE id = 5").Scan(&key))
	require.Equal(t, "original", key)
}

func checkInstanceSelectionMigration(ctx context.Context, t *testing.T, conn *sql.DB, fsys fs.ReadFileFS, migration string) {
	t.Helper()

	_, err := conn.ExecContext(ctx, `
        CREATE TABLE instances (id INTEGER PRIMARY KEY);
        INSERT INTO instances VALUES (1), (2);
        CREATE TABLE automations (id INTEGER PRIMARY KEY);
        INSERT INTO automations VALUES (1);`)
	require.NoError(t, err)
	data, err := fsys.ReadFile(migration)
	require.NoError(t, err)
	_, err = conn.ExecContext(ctx, string(data))
	require.NoError(t, err)
	var keys, scoped int
	require.NoError(t, conn.QueryRowContext(ctx, "SELECT COUNT(DISTINCT selection_key) FROM instances WHERE selection_key <> ''").Scan(&keys))
	require.Equal(t, 2, keys)
	require.NoError(t, conn.QueryRowContext(ctx, "SELECT COUNT(*) FROM automations WHERE instance_selection IS NULL").Scan(&scoped))
	require.Equal(t, 1, scoped)
}
