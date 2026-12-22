// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/pkg/hardlink"
)

func TestDirScanStore_UpsertFile_ReplacesChangedFileIDForSamePath(t *testing.T) {
	ctx := context.Background()
	db := setupDirScanTestDB(t)

	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	instance, err := instanceStore.Create(ctx, "Test", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)

	store := models.NewDirScanStore(db)
	dir, err := store.CreateDirectory(ctx, &models.DirScanDirectory{
		Path:                "/data/media",
		Enabled:             true,
		TargetInstanceID:    instance.ID,
		ScanIntervalMinutes: 60,
	})
	require.NoError(t, err)

	file := &models.DirScanFile{
		DirectoryID: dir.ID,
		FilePath:    "/data/media/file.mkv",
		FileSize:    1,
		FileModTime: time.Now(),
		FileID:      bytesOfLength(12, 1),
		Status:      models.DirScanFileStatusPending,
	}
	require.NoError(t, store.UpsertFile(ctx, file))

	file.FileID = bytesOfLength(24, 2)
	require.NoError(t, store.UpsertFile(ctx, file))

	files, err := store.ListFiles(ctx, dir.ID, nil, 10, 0)
	require.NoError(t, err)
	require.Len(t, files, 1)
	require.Equal(t, file.FileID, files[0].FileID)
}

func TestDirScanStore_UpsertFile_RoundTripsSearchedIndexerIDs(t *testing.T) {
	ctx := context.Background()
	db := setupDirScanTestDB(t)

	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	instance, err := instanceStore.Create(ctx, "Test", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)

	store := models.NewDirScanStore(db)
	dir, err := store.CreateDirectory(ctx, &models.DirScanDirectory{
		Path:                "/data/media",
		Enabled:             true,
		TargetInstanceID:    instance.ID,
		ScanIntervalMinutes: 60,
	})
	require.NoError(t, err)

	file := &models.DirScanFile{
		DirectoryID:        dir.ID,
		FilePath:           "/data/media/file.mkv",
		FileSize:           1,
		FileModTime:        time.Now(),
		Status:             models.DirScanFileStatusNoMatch,
		SearchedIndexerIDs: []int{3, 7},
	}
	require.NoError(t, store.UpsertFile(ctx, file))

	files, err := store.ListFiles(ctx, dir.ID, nil, 10, 0)
	require.NoError(t, err)
	require.Len(t, files, 1)
	require.Equal(t, []int{3, 7}, files[0].SearchedIndexerIDs)

	file.SearchedIndexerIDs = nil
	require.NoError(t, store.UpsertFile(ctx, file))
	files, err = store.ListFiles(ctx, dir.ID, nil, 10, 0)
	require.NoError(t, err)
	require.Len(t, files, 1)
	require.Nil(t, files[0].SearchedIndexerIDs)
}

func TestDirScanStore_RequeueNoMatchFiles(t *testing.T) {
	ctx := context.Background()
	db := setupDirScanTestDB(t)

	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	instance, err := instanceStore.Create(ctx, "Test", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)

	store := models.NewDirScanStore(db)
	dir, err := store.CreateDirectory(ctx, &models.DirScanDirectory{
		Path:                "/data/media",
		Enabled:             true,
		TargetInstanceID:    instance.ID,
		ScanIntervalMinutes: 60,
	})
	require.NoError(t, err)

	seed := []*models.DirScanFile{
		{FilePath: "/data/media/a.mkv", Status: models.DirScanFileStatusNoMatch, SearchedIndexerIDs: []int{1}},
		{FilePath: "/data/media/b.mkv", Status: models.DirScanFileStatusNoMatch},
		{FilePath: "/data/media/c.mkv", Status: models.DirScanFileStatusMatched, MatchedTorrentHash: "abc"},
		{FilePath: "/data/media/d.mkv", Status: models.DirScanFileStatusPending},
	}
	for _, f := range seed {
		f.DirectoryID = dir.ID
		f.FileSize = 1
		f.FileModTime = time.Now()
		require.NoError(t, store.UpsertFile(ctx, f))
	}

	requeued, err := store.RequeueNoMatchFiles(ctx, dir.ID)
	require.NoError(t, err)
	require.EqualValues(t, 2, requeued)

	files, err := store.ListFiles(ctx, dir.ID, nil, 10, 0)
	require.NoError(t, err)
	require.Len(t, files, 4)

	byPath := make(map[string]*models.DirScanFile, len(files))
	for _, f := range files {
		byPath[f.FilePath] = f
	}
	require.Equal(t, models.DirScanFileStatusPending, byPath["/data/media/a.mkv"].Status)
	require.Nil(t, byPath["/data/media/a.mkv"].SearchedIndexerIDs)
	require.Equal(t, models.DirScanFileStatusPending, byPath["/data/media/b.mkv"].Status)
	require.Equal(t, models.DirScanFileStatusMatched, byPath["/data/media/c.mkv"].Status)
	require.Equal(t, "abc", byPath["/data/media/c.mkv"].MatchedTorrentHash)
	require.Equal(t, models.DirScanFileStatusPending, byPath["/data/media/d.mkv"].Status)
}

func bytesOfLength(length int, value byte) []byte {
	result := make([]byte, length)
	for i := range result {
		result[i] = value
	}
	return result
}

func TestDirScanStore_UpdateDirectory_ClearsFileIDsWhenTargetInstanceChanges(t *testing.T) {
	ctx := context.Background()
	db := setupDirScanTestDB(t)

	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	first, err := instanceStore.Create(ctx, "First", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	second, err := instanceStore.Create(ctx, "Second", "http://localhost:8081", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)

	store := models.NewDirScanStore(db)
	dir, err := store.CreateDirectory(ctx, &models.DirScanDirectory{
		Path:                "/data/media",
		Enabled:             true,
		TargetInstanceID:    first.ID,
		ScanIntervalMinutes: 60,
	})
	require.NoError(t, err)

	id := hardlink.UnixFileID(7, 42).Bytes()
	require.NoError(t, store.UpsertFile(ctx, &models.DirScanFile{
		DirectoryID: dir.ID,
		FilePath:    "/data/media/a.mkv",
		FileSize:    1,
		FileModTime: time.Now(),
		FileID:      id,
		Status:      models.DirScanFileStatusPending,
	}))

	enabled := false
	_, err = store.UpdateDirectory(ctx, dir.ID, &models.DirScanDirectoryUpdateParams{Enabled: &enabled})
	require.NoError(t, err)
	files, err := store.ListFiles(ctx, dir.ID, nil, 10, 0)
	require.NoError(t, err)
	require.Len(t, files, 1)
	require.Equal(t, id, files[0].FileID, "an update that keeps the instance keeps the IDs")

	_, err = store.UpdateDirectory(ctx, dir.ID, &models.DirScanDirectoryUpdateParams{TargetInstanceID: &second.ID})
	require.NoError(t, err)
	files, err = store.ListFiles(ctx, dir.ID, nil, 10, 0)
	require.NoError(t, err)
	require.Len(t, files, 1)
	require.Empty(t, files[0].FileID)
}

func TestDirScanStore_UpdateDirectory_KeepsFileIDsWhenTheUpdateFails(t *testing.T) {
	ctx := context.Background()
	db := setupDirScanTestDB(t)

	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	first, err := instanceStore.Create(ctx, "First", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	second, err := instanceStore.Create(ctx, "Second", "http://localhost:8081", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)

	store := models.NewDirScanStore(db)
	dir, err := store.CreateDirectory(ctx, &models.DirScanDirectory{
		Path:                "/data/media",
		Enabled:             true,
		TargetInstanceID:    first.ID,
		ScanIntervalMinutes: 60,
	})
	require.NoError(t, err)

	id := hardlink.UnixFileID(7, 42).Bytes()
	require.NoError(t, store.UpsertFile(ctx, &models.DirScanFile{
		DirectoryID: dir.ID,
		FilePath:    "/data/media/a.mkv",
		FileSize:    1,
		FileModTime: time.Now(),
		FileID:      id,
		Status:      models.DirScanFileStatusPending,
	}))

	missingArr := 999999
	_, err = store.UpdateDirectory(ctx, dir.ID, &models.DirScanDirectoryUpdateParams{
		TargetInstanceID: &second.ID,
		ArrInstanceID:    &missingArr,
	})
	require.Error(t, err)

	got, err := store.GetDirectory(ctx, dir.ID)
	require.NoError(t, err)
	require.Equal(t, first.ID, got.TargetInstanceID, "the rejected update keeps the old target")
	files, err := store.ListFiles(ctx, dir.ID, nil, 10, 0)
	require.NoError(t, err)
	require.Len(t, files, 1)
	require.Equal(t, id, files[0].FileID, "the rejected update keeps the stored IDs")
}

func TestDirScanStore_UpsertFilesBatchAndTouchSQLite(t *testing.T) {
	t.Parallel()
	runDirScanBatchUpsertTests(t, testdb.NewMigratedSQLite(t, "dirscan-batch"))
}

func TestDirScanStore_UpsertFilesBatchAndTouchPostgresIntegration(t *testing.T) {
	runDirScanBatchUpsertTests(t, testdb.NewMigratedPostgres(t, "dirscan-batch"))
}

func runDirScanBatchUpsertTests(t *testing.T, db *database.DB) {
	t.Helper()
	ctx := t.Context()

	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	instance, err := instanceStore.Create(ctx, "Test", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)

	store := models.NewDirScanStore(db)
	dir, err := store.CreateDirectory(ctx, &models.DirScanDirectory{
		Path:                "/data/batch",
		Enabled:             true,
		TargetInstanceID:    instance.ID,
		ScanIntervalMinutes: 60,
	})
	require.NoError(t, err)

	baseTime := time.Date(2026, time.July, 1, 12, 0, 0, 0, time.UTC)

	batch := make([]*models.DirScanFile, 0, 125)
	for i := range 125 {
		batch = append(batch, &models.DirScanFile{
			DirectoryID:        dir.ID,
			FilePath:           fmt.Sprintf("/data/batch/file_%03d.mkv", i),
			FileSize:           int64(1000 + i),
			FileModTime:        baseTime,
			FileID:             hardlink.UnixFileID(7, uint64(i+1)).Bytes(),
			Status:             models.DirScanFileStatusNoMatch,
			SearchedIndexerIDs: []int{1, 2},
		})
	}
	require.NoError(t, store.UpsertFilesBatch(ctx, batch))

	listed, err := store.ListFiles(ctx, dir.ID, nil, 200, 0)
	require.NoError(t, err)
	require.Len(t, listed, 125)

	oldStamp := baseTime.Add(-48 * time.Hour)
	_, err = db.ExecContext(ctx, `UPDATE dir_scan_files SET last_processed_at = ? WHERE directory_id = ?`, storedTimestamp(db, oldStamp), dir.ID)
	require.NoError(t, err)

	touchIDs := []int64{listed[0].ID, listed[1].ID}
	require.NoError(t, store.TouchFilesLastProcessed(ctx, dir.ID, touchIDs))

	afterTouch, err := store.GetFilesByPath(ctx, dir.ID, []string{listed[0].FilePath, listed[1].FilePath, listed[2].FilePath})
	require.NoError(t, err)
	byPath := make(map[string]*models.DirScanFile, len(afterTouch))
	for _, f := range afterTouch {
		byPath[f.FilePath] = f
	}
	require.True(t, byPath[listed[0].FilePath].LastProcessedAt.After(oldStamp))
	require.True(t, byPath[listed[1].FilePath].LastProcessedAt.After(oldStamp))
	require.Equal(t, oldStamp.Unix(), byPath[listed[2].FilePath].LastProcessedAt.Unix())
	require.Equal(t, models.DirScanFileStatusNoMatch, byPath[listed[0].FilePath].Status)
	require.Equal(t, []int{1, 2}, byPath[listed[0].FilePath].SearchedIndexerIDs)

	collisionBatch := []*models.DirScanFile{
		{
			DirectoryID: dir.ID,
			FilePath:    "/data/batch/renamed_000.mkv",
			FileSize:    1000,
			FileModTime: baseTime,
			FileID:      hardlink.UnixFileID(7, 1).Bytes(),
			Status:      models.DirScanFileStatusMatched,
		},
		{
			DirectoryID: dir.ID,
			FilePath:    "/data/batch/file_002.mkv",
			FileSize:    1001,
			FileModTime: baseTime,
			FileID:      hardlink.UnixFileID(7, 2).Bytes(),
			Status:      models.DirScanFileStatusAlreadySeeding,
		},
		{
			DirectoryID: dir.ID,
			FilePath:    "/data/batch/dup_in_batch.mkv",
			FileSize:    10,
			FileModTime: baseTime,
			Status:      models.DirScanFileStatusPending,
		},
		{
			DirectoryID: dir.ID,
			FilePath:    "/data/batch/dup_in_batch.mkv",
			FileSize:    20,
			FileModTime: baseTime,
			Status:      models.DirScanFileStatusNoMatch,
		},
	}
	require.NoError(t, store.UpsertFilesBatch(ctx, collisionBatch))

	finalFiles, err := store.ListFiles(ctx, dir.ID, nil, 200, 0)
	require.NoError(t, err)
	require.Len(t, finalFiles, 125)

	finalByPath := make(map[string]*models.DirScanFile, len(finalFiles))
	for _, f := range finalFiles {
		finalByPath[f.FilePath] = f
	}
	require.NotContains(t, finalByPath, "/data/batch/file_000.mkv")
	require.NotContains(t, finalByPath, "/data/batch/file_001.mkv")
	require.Equal(t, models.DirScanFileStatusMatched, finalByPath["/data/batch/renamed_000.mkv"].Status)
	require.Equal(t, hardlink.UnixFileID(7, 2).Bytes(), finalByPath["/data/batch/file_002.mkv"].FileID)
	require.Equal(t, models.DirScanFileStatusAlreadySeeding, finalByPath["/data/batch/file_002.mkv"].Status)
	require.Equal(t, int64(20), finalByPath["/data/batch/dup_in_batch.mkv"].FileSize)
	require.Equal(t, models.DirScanFileStatusNoMatch, finalByPath["/data/batch/dup_in_batch.mkv"].Status)
}

func TestDirScanStore_UpsertFilesBatchChunkingSQLite(t *testing.T) {
	t.Parallel()
	runDirScanBatchChunkingTests(t, testdb.NewMigratedSQLite(t, "dirscan-batch-chunking"))
}

func TestDirScanStore_UpsertFilesBatchChunkingPostgresIntegration(t *testing.T) {
	runDirScanBatchChunkingTests(t, testdb.NewMigratedPostgres(t, "dirscan-batch-chunking"))
}

func runDirScanBatchChunkingTests(t *testing.T, db *database.DB) {
	t.Helper()
	ctx := t.Context()

	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	instance, err := instanceStore.Create(ctx, "Test", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	store := models.NewDirScanStore(db)

	const (
		hash       = "abcdef0123456789abcdef0123456789abcdef01"
		missingDir = -1
		status     = models.DirScanFileStatusMatched
	)
	modTime := time.Date(2026, time.July, 1, 12, 0, 0, 0, time.UTC)
	sharedID := hardlink.UnixFileID(9, 1).Bytes()
	file := func(dir int, path string, fileID []byte, matchedHash string) fileInDir {
		return fileInDir{dir: dir, file: &models.DirScanFile{
			FilePath:           path,
			FileSize:           10,
			FileModTime:        modTime,
			FileID:             fileID,
			Status:             status,
			MatchedTorrentHash: matchedHash,
		}}
	}

	tests := []struct {
		name           string
		existing       []fileInDir
		batch          []fileInDir
		wantErr        bool
		wantPathHashes map[int]map[string]string
	}{
		{
			name:           "stores the matched torrent hash",
			batch:          []fileInDir{file(0, "/a.mkv", nil, hash)},
			wantPathHashes: map[int]map[string]string{0: {"/a.mkv": hash}},
		},
		{
			name:           "two hardlinks in one batch keep the last path, as UpsertFile does",
			batch:          []fileInDir{file(0, "/a.mkv", sharedID, ""), file(0, "/b.mkv", sharedID, "")},
			wantPathHashes: map[int]map[string]string{0: {"/b.mkv": ""}},
		},
		{
			name:           "a renamed file after a file of another directory replaces its old row",
			existing:       []fileInDir{file(1, "/old.mkv", sharedID, "")},
			batch:          []fileInDir{file(0, "/a.mkv", nil, ""), file(1, "/new.mkv", sharedID, "")},
			wantPathHashes: map[int]map[string]string{0: {"/a.mkv": ""}, 1: {"/new.mkv": ""}},
		},
		{
			name:           "a failed chunk rolls back the chunks before it",
			batch:          []fileInDir{file(0, "/a.mkv", nil, ""), file(missingDir, "/b.mkv", nil, "")},
			wantErr:        true,
			wantPathHashes: map[int]map[string]string{0: {}},
		},
	}

	for i, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dirIDs := make([]int, 2)
			for d := range dirIDs {
				dir, err := store.CreateDirectory(ctx, &models.DirScanDirectory{
					Path:                fmt.Sprintf("/data/chunking-%d-%d", i, d),
					Enabled:             true,
					TargetInstanceID:    instance.ID,
					ScanIntervalMinutes: 60,
				})
				require.NoError(t, err)
				dirIDs[d] = dir.ID
			}
			resolve := func(files []fileInDir) []*models.DirScanFile {
				out := make([]*models.DirScanFile, 0, len(files))
				for _, f := range files {
					f.file.DirectoryID = 999999
					if f.dir != missingDir {
						f.file.DirectoryID = dirIDs[f.dir]
					}
					out = append(out, f.file)
				}
				return out
			}

			require.NoError(t, store.UpsertFilesBatch(ctx, resolve(tt.existing)))
			err := store.UpsertFilesBatch(ctx, resolve(tt.batch))
			if tt.wantErr {
				require.Error(t, err)
			} else {
				require.NoError(t, err)
			}

			for d, wantFiles := range tt.wantPathHashes {
				stored, err := store.ListFiles(ctx, dirIDs[d], nil, 10, 0)
				require.NoError(t, err)
				got := make(map[string]string, len(stored))
				for _, f := range stored {
					got[f.FilePath] = f.MatchedTorrentHash
				}
				require.Equal(t, wantFiles, got, "directory %d", d)
			}
		})
	}
}

type fileInDir struct {
	dir  int
	file *models.DirScanFile
}
