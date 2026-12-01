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

func TestSeasonPackCooldownsMigrationDeletesPackfailRowsSQLite(t *testing.T) {
	t.Parallel()

	conn, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "test.db"))
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, conn.Close()) })
	checkSeasonPackCooldownsMigration(t.Context(), t, conn, migrationsFS, "migrations/136_add_cross_seed_season_pack_cooldowns.sql")
}

func TestSeasonPackCooldownsMigrationDeletesPackfailRowsPostgresIntegration(t *testing.T) {
	t.Parallel()

	ctx, dsn := openPostgresTestSchema(t)
	conn, err := sql.Open("pgx", dsn)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, conn.Close()) })
	checkSeasonPackCooldownsMigration(ctx, t, conn, postgresMigrationsFS, "postgres_migrations/136_add_cross_seed_season_pack_cooldowns.sql")
}

func checkSeasonPackCooldownsMigration(ctx context.Context, t *testing.T, conn *sql.DB, fsys fs.ReadFileFS, migration string) {
	t.Helper()

	const legacySchema = `
		CREATE TABLE cross_seed_search_history (
			id INTEGER PRIMARY KEY,
			instance_id INTEGER NOT NULL,
			torrent_hash TEXT NOT NULL
		);
		INSERT INTO cross_seed_search_history (id, instance_id, torrent_hash) VALUES
			(1, 1, 'packfail:harborlightss021080pwebh264luma'),
			(2, 1, 'abcdef0123456789abcdef0123456789abcdef01'),
			(3, 1, 'season:harbor lights:s02'),
			(4, 2, 'packfail:amberquays011080pwebx264grp9');
	`

	_, err := conn.ExecContext(ctx, legacySchema)
	require.NoError(t, err)
	body, err := fsys.ReadFile(migration)
	require.NoError(t, err)
	_, err = conn.ExecContext(ctx, string(body))
	require.NoError(t, err)

	rows, err := conn.QueryContext(ctx, "SELECT torrent_hash FROM cross_seed_search_history ORDER BY id")
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, rows.Close()) })
	var kept []string
	for rows.Next() {
		var hash string
		require.NoError(t, rows.Scan(&hash))
		kept = append(kept, hash)
	}
	require.NoError(t, rows.Err())
	require.Equal(t, []string{"abcdef0123456789abcdef0123456789abcdef01", "season:harbor lights:s02"}, kept)

	_, err = conn.ExecContext(ctx, "INSERT INTO cross_seed_season_pack_cooldowns (scope, pack_key, failed_at) VALUES ('release', 'key', CURRENT_TIMESTAMP)")
	require.NoError(t, err)
	var usable int
	var heldForGood bool
	require.NoError(t, conn.QueryRowContext(ctx, "SELECT usable_episodes, held_for_good FROM cross_seed_season_pack_cooldowns").Scan(&usable, &heldForGood))
	require.Zero(t, usable)
	require.False(t, heldForGood)
}
