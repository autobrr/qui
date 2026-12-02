// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package database

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

const seedTransfers = `
INSERT INTO torrent_transfers (id, kind, state, started_by, source_instance_id, target_instance_id,
	source_endpoint_json, target_endpoint_json, retry_at, failure_class, failure_reason, finished_at) VALUES
	(1, 'transfer', 'running', 'user', 1, 2, '{}', '{}', NULL, '', '', NULL),
	(2, 'transfer', 'failed', 'user', 1, 2, '{}', '{}', '2026-12-01 10:00:00', 'temporary', 'qBittorrent did not answer', NULL),
	(3, 'transfer', 'done', 'user', 1, 2, '{}', '{}', NULL, '', '', '2026-11-30 09:00:00');
INSERT INTO torrent_transfer_claims (instance_id, hash, transfer_id) VALUES
	(1, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 1),
	(1, 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 2);
INSERT INTO helper_torrents (instance_id, hash, random, owner_kind, owner_id) VALUES
	(2, 'cccccccccccccccccccccccccccccccccccccccc', x'01', 'transfer', 1);`

const transferTablesMigration = "126_add_transfers_and_shares.sql"

const transferRows = `SELECT id || '|' || state || '|' || failure_class || '|' || failure_reason || '|' || COALESCE(finished_at, 'unfinished')
	FROM torrent_transfers ORDER BY id`

func TestTheCopyFailsEachUnfinishedTransferForGood(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "qui.db")
	openForCopy(t, path, "v1.38.0", copyTestMigrations(t))
	execSQLiteFile(t, path, seedTransfers)
	live := querySQLiteFile(t, path, transferRows)

	copied := openForCopy(t, path, "v1.39.0-nightly.20261201", copyTestMigrations(t, "a"))

	require.NoError(t, copied.Err)
	require.Equal(t, []string{"qui-v1.38.0.db"}, dataFolderFiles(t, dir), "no journal file stays beside the copy")
	header := make([]byte, 20)
	f, err := os.Open(copied.Path)
	require.NoError(t, err)
	_, err = f.Read(header)
	require.NoError(t, f.Close())
	require.NoError(t, err)
	require.Equal(t, []byte{1, 1}, header[18:20], "the copy is in rollback-journal mode, so it never has a WAL file")

	rows := querySQLiteFile(t, copied.Path, transferRows)
	require.Len(t, rows, 3)
	for i, prefix := range []string{
		"1|failed|permanent|qui restored an older copy of the database|",
		"2|failed|permanent|qui restored an older copy of the database|",
	} {
		require.True(t, strings.HasPrefix(rows[i], prefix), rows[i])
		require.NotContains(t, rows[i], "unfinished")
	}
	require.Equal(t, "3|done|||2026-11-30 09:00:00", rows[2])
	require.Empty(t, querySQLiteFile(t, copied.Path, "SELECT hash FROM torrent_transfer_claims"))
	require.Equal(t, []string{"cccccccccccccccccccccccccccccccccccccccc"}, querySQLiteFile(t, copied.Path, "SELECT hash FROM helper_torrents"))
	require.Equal(t, []string{"ok"}, querySQLiteFile(t, copied.Path, "PRAGMA integrity_check"))

	require.Equal(t, live, querySQLiteFile(t, path, transferRows), "qui.db keeps each Transfer as it was")
	require.Len(t, querySQLiteFile(t, path, "SELECT hash FROM torrent_transfer_claims"), 2)
}

func TestAFailureToEndTheTransfersInTheCopyIsAFailedCopy(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "qui.db")
	openForCopy(t, path, "v1.38.0", copyTestMigrations(t))
	execSQLiteFile(t, path, seedTransfers)
	execSQLiteFile(t, path, `CREATE TRIGGER refuse_transfer_updates BEFORE UPDATE ON torrent_transfers
		BEGIN SELECT RAISE(ABORT, 'refused'); END`)
	live := querySQLiteFile(t, path, transferRows)

	copied := openForCopy(t, path, "v1.39.0-nightly.20261201", copyTestMigrations(t, "a"))

	require.ErrorContains(t, copied.Err, "fail the Transfers in the copy")
	require.Empty(t, dataFolderFiles(t, dir), "no copy and no temporary file stay")
	require.Contains(t, querySQLiteFile(t, path, "SELECT filename FROM migrations"), "900_copy_test_a.sql")
	require.Equal(t, live, querySQLiteFile(t, path, transferRows))
}

func TestACopyWithoutTheTransferTableKeepsItsRows(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "qui.db")
	set := migrationSetWithExtras(t, EmbeddedMigrations().SQLite)
	for name := range set {
		if name >= transferTablesMigration {
			delete(set, name)
		}
	}
	openForCopy(t, path, "", Migrations{SQLite: set})
	want := querySQLiteFile(t, path, "SELECT filename FROM migrations ORDER BY filename")

	copied := openForCopy(t, path, "v1.38.0", copyTestMigrations(t))

	require.NoError(t, copied.Err)
	require.Empty(t, querySQLiteFile(t, copied.Path, "SELECT name FROM sqlite_master WHERE name = 'torrent_transfers'"))
	require.Equal(t, want, querySQLiteFile(t, copied.Path, "SELECT filename FROM migrations ORDER BY filename"))
	require.Equal(t, []string{"ok"}, querySQLiteFile(t, copied.Path, "PRAGMA integrity_check"))
}
