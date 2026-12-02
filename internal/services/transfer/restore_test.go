// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"io/fs"
	"os"
	"testing"
	"testing/fstest"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/services/transfer"
)

func newerMigrations(t *testing.T) database.Migrations {
	t.Helper()
	embedded := database.EmbeddedMigrations().SQLite
	files, err := fs.Glob(embedded, "*.sql")
	require.NoError(t, err)
	set := fstest.MapFS{"900_restore_test.sql": &fstest.MapFile{Data: []byte("CREATE TABLE restore_test (id INTEGER);")}}
	for _, name := range files {
		body, err := fs.ReadFile(embedded, name)
		require.NoError(t, err)
		set[name] = &fstest.MapFile{Data: body}
	}
	return database.Migrations{SQLite: set}
}

func TestARestoredCopyResumesNoTransferAndRetryStartsANewOne(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	runCrashChild(t, crash{DB: r.dbPath, Request: r.request(s), At: "after:remove from source"}, make(chan *os.Process, 1), false)
	closeService(t, r.svc)
	var id int64
	require.NoError(t, r.db.QueryRowContext(t.Context(), `SELECT id FROM torrent_transfers`).Scan(&id))

	updated, copied, err := database.Open(database.OpenOptions{
		Engine: string(database.DialectSQLite), SQLitePath: r.dbPath, Version: "v1.38.0", Migrations: newerMigrations(t),
	})
	require.NoError(t, err)
	require.NoError(t, updated.Close())
	require.NoError(t, copied.Err)

	r.db = openDB(t, copied.Path)
	r.deps, r.instances, r.sync = wire(t, r.db, r.disk, r.now)
	r.store = r.deps.Store
	r.start()
	r.svc.Wait()

	record := r.get(id)
	require.Equal(t, transfer.StateFailed, record.State)
	require.Equal(t, transfer.FailurePermanent, record.FailureClass)
	require.Equal(t, "qui restored an older copy of the database", record.FailureReason)
	require.False(t, record.FinishedAt.IsZero())
	require.Zero(t, r.src.Writes("torrents/delete"), "the stale removal does not run")
	require.True(t, r.src.Has(s.hash))
	require.False(t, r.store.IsClaimed(r.source.ID, mustParse(t, s.hash)), "the restored version holds no torrent")
	require.Equal(t, contents(s, showName), tree(t, r.dstDir), "the files on the target stay")

	r.dst.DeleteElsewhereKeepFiles(s.hash)
	retried, err := r.svc.Retry(t.Context(), id)
	require.NoError(t, err)
	r.svc.Wait()

	require.NotEqual(t, id, retried, "Retry starts a new Transfer")
	again := r.get(retried)
	require.Equal(t, transfer.StateDone, again.State, again.FailureReason)
	require.Equal(t, record.Steps[0].Name, again.Steps[0].Name, "the new Transfer starts at the first step")
	require.True(t, r.dst.Has(s.hash))
	require.False(t, r.src.Has(s.hash))
}
