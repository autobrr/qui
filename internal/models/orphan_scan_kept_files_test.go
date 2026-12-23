// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestOrphanScanStore_DeleteKeptFilesOfEarlierRuns(t *testing.T) {
	t.Parallel()
	runDeleteKeptFilesOfEarlierRuns(t, testdb.NewMigratedSQLite)
}

func TestOrphanScanStore_DeleteKeptFilesOfEarlierRunsPostgresIntegration(t *testing.T) {
	runDeleteKeptFilesOfEarlierRuns(t, testdb.NewMigratedPostgres)
}

func runDeleteKeptFilesOfEarlierRuns(t *testing.T, newDB func(testing.TB, string) *database.DB) {
	t.Helper()
	ctx := t.Context()
	db := newDB(t, "orphan-kept-files")
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	store := models.NewOrphanScanStore(db)
	keep := func(instanceID int) int64 {
		runID, err := store.CreateRunIfNoActive(ctx, instanceID, "scheduled")
		require.NoError(t, err)
		require.NoError(t, store.InsertFiles(ctx, runID, []models.OrphanScanFile{
			{FilePath: "/data/links/x.mkv", Status: models.OrphanScanFileStatusPending, LinkBaseDirOnly: true},
			{FilePath: "/data/downloads/old.mkv", Status: models.OrphanScanFileStatusPending},
		}))
		found, kept, err := store.KeepLinkBaseDirOnlyFiles(ctx, runID)
		require.NoError(t, err)
		require.Equal(t, []int{2, 1}, []int{found, kept})
		require.NoError(t, store.UpdateRunCompleted(ctx, runID, 0, 0, 0, ""))
		return runID
	}
	names := []string{"scanned", "other"}
	ids := make([]int, 0, len(names))
	for _, name := range names {
		instance, err := instances.Create(ctx, name, "http://example.invalid", "user", "pass", nil, nil, false, nil)
		require.NoError(t, err)
		ids = append(ids, instance.ID)
	}
	first, other, second, later := keep(ids[0]), keep(ids[1]), keep(ids[0]), keep(ids[0])

	require.NoError(t, store.DeleteKeptFilesOfEarlierRuns(ctx, second))

	for runID, want := range map[int64]int{first: 1, other: 2, second: 2, later: 2} {
		files, err := store.ListFiles(ctx, runID, 10, 0, "")
		require.NoError(t, err)
		require.Len(t, files, want)
		run, err := store.GetRun(ctx, runID)
		require.NoError(t, err)
		require.Equal(t, 1, run.FilesKept)
		require.Equal(t, 2, run.FilesFound)
	}
}

func TestOrphanScanStore_KeepLinkBaseDirOnlyFilesKeepsNothingWhenTheCountsFail(t *testing.T) {
	ctx := t.Context()
	db := testdb.NewMigratedSQLite(t, "orphan-kept-files-atomic")
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	instance, err := instances.Create(ctx, "test", "http://example.invalid", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	store := models.NewOrphanScanStore(db)
	runID, err := store.CreateRunIfNoActive(ctx, instance.ID, "scheduled")
	require.NoError(t, err)
	require.NoError(t, store.InsertFiles(ctx, runID, []models.OrphanScanFile{
		{FilePath: "/data/links/x.mkv", Status: models.OrphanScanFileStatusPending, LinkBaseDirOnly: true},
	}))
	_, err = db.ExecContext(ctx, `CREATE TRIGGER reject BEFORE UPDATE OF files_kept ON orphan_scan_runs
		BEGIN SELECT RAISE(ABORT, 'write failed'); END`)
	require.NoError(t, err)

	_, _, err = store.KeepLinkBaseDirOnlyFiles(ctx, runID)
	require.ErrorContains(t, err, "write failed")
	files, err := store.ListFiles(ctx, runID, 10, 0, "")
	require.NoError(t, err)
	require.Len(t, files, 1)
	require.Equal(t, models.OrphanScanFileStatusPending, files[0].Status)

	_, err = db.ExecContext(ctx, `DROP TRIGGER reject`)
	require.NoError(t, err)
	found, kept, err := store.KeepLinkBaseDirOnlyFiles(ctx, runID)
	require.NoError(t, err)
	require.Equal(t, []int{1, 1}, []int{found, kept})
}
