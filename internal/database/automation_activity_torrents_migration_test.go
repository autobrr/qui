// Copyright (c) 2025-2026, s0up and the autobrr contributors.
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

func TestAutomationActivityTorrentsMigrationSQLite(t *testing.T) {
	t.Parallel()

	conn, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "test.db"))
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, conn.Close()) })
	conn.SetMaxOpenConns(1)
	_, err = conn.ExecContext(t.Context(), "PRAGMA foreign_keys = ON")
	require.NoError(t, err)
	checkAutomationActivityTorrentsMigration(t.Context(), t, conn, migrationsFS, "migrations")
}

func TestAutomationActivityTorrentsMigrationPostgresIntegration(t *testing.T) {
	t.Parallel()

	ctx, dsn := openPostgresTestSchema(t)
	conn, err := sql.Open("pgx", dsn)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, conn.Close()) })
	checkAutomationActivityTorrentsMigration(ctx, t, conn, postgresMigrationsFS, "postgres_migrations")
}

func checkAutomationActivityTorrentsMigration(ctx context.Context, t *testing.T, conn *sql.DB, fsys fs.ReadFileFS, dir string) {
	t.Helper()

	exec := func(query string) {
		_, err := conn.ExecContext(ctx, query)
		require.NoError(t, err)
	}
	exec(`CREATE TABLE instances (id INTEGER PRIMARY KEY)`)
	exec(`CREATE TABLE automation_activity (
		id INTEGER PRIMARY KEY,
		instance_id INTEGER NOT NULL REFERENCES instances(id) ON DELETE CASCADE
	)`)
	body, err := fsys.ReadFile(dir + "/135_add_automation_activity_torrents.sql")
	require.NoError(t, err)
	exec(string(body))

	exec(`INSERT INTO instances (id) VALUES (1), (2)`)
	exec(`INSERT INTO automation_activity (id, instance_id) VALUES (10, 1), (11, 1), (20, 2)`)
	exec(`INSERT INTO automation_activity_torrents (activity_id, item_index, hash, name, size, ratio)
		VALUES (10, 0, 'a', 'A', 1, 0.5), (10, 1, 'b', 'B', NULL, NULL), (11, 0, 'c', 'C', 2, 1.5), (20, 0, 'd', 'D', 3, 2.5)`)

	_, err = conn.ExecContext(ctx, `INSERT INTO automation_activity_torrents (activity_id, item_index, hash, name) VALUES (99, 0, 'x', 'X')`)
	require.Error(t, err, "a torrent needs its entry")

	exec(`DELETE FROM automation_activity WHERE id = 10`)
	exec(`DELETE FROM instances WHERE id = 2`)

	rows, err := conn.QueryContext(ctx, `SELECT activity_id, hash FROM automation_activity_torrents ORDER BY activity_id, item_index`)
	require.NoError(t, err)
	defer rows.Close()
	left := map[int]string{}
	for rows.Next() {
		var activityID int
		var hash string
		require.NoError(t, rows.Scan(&activityID, &hash))
		left[activityID] = hash
	}
	require.NoError(t, rows.Err())
	require.Equal(t, map[int]string{11: "c"}, left, "deleting an entry or its instance deletes its torrents")
}
