// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/pkg/infohash"
)

func (sm *SyncManager) noteRename(ctx context.Context, instanceID int, hash infohash.Hash, kind ChangeKind, oldPath, newPath string) {
	torrents := writeTorrents{hashes: []string{hash.String()}, files: []string{hash.String()}}
	sm.dropChangeFiles(ctx, instanceID, Change{Kind: kind, OldPath: oldPath, NewPath: newPath}, torrents, filesRenameNote)
}

func dropFiles(ctx context.Context, sm *SyncManager, instanceID int, hash string) error {
	id := testHash(hash).String()
	defer sm.notifyFilesChanged(instanceID, id)
	return sm.dropCachedFiles(ctx, instanceID, []string{id}, fileRename{})
}

func TestOldFileListArrivingAfterRenameConfirmationCannotReplaceIt(t *testing.T) {
	t.Parallel()
	rig := newFilesModeRig(longHash, shortHash)
	newFiles := qbt.TorrentFiles{{Name: "Show.S01/pilot.mkv", Size: 2048}}
	rig.sm.noteRename(t.Context(), 1, testHash(longHash), ChangeRenameFile, seededFiles()[0].Name, newFiles[0].Name)

	read := FileListRead{Freshness: FilesUntilChanged()}
	started, release := make(chan struct{}), make(chan struct{})
	unblock := sync.OnceFunc(func() { close(release) })
	defer unblock()
	var filling atomic.Bool
	filling.Store(true)
	read.OnStale = func(_ int, hash string) {
		if hash == longHash {
			filling.Store(false)
		}
	}
	rig.client.onFetch = func() {
		if rig.client.requests() == 1 {
			close(started)
			<-release
		}
	}
	done := make(chan error, 1)
	go func() {
		_, err := rig.sm.GetTorrentFilesBatch(t.Context(), 1, []string{longHash}, read)
		done <- err
	}()
	<-started
	rig.sm.noteRename(t.Context(), 1, testHash(shortHash), ChangeRenameFile, seededFiles()[0].Name, newFiles[0].Name)
	rig.client.mu.Lock()
	rig.client.files[longHash] = newFiles
	rig.client.files[shortHash] = newFiles
	rig.client.mu.Unlock()

	expected := map[string]qbt.TorrentFiles{longHash: newFiles, shortHash: newFiles}
	require.Equal(t, expected, rig.read(t, read, longHash, shortHash))
	unblock()
	require.NoError(t, <-done)
	require.False(t, filling.Load(), "a cross-seed fill started during a rename must also discard a late response")
	require.Equal(t, expected, rig.read(t, read, longHash, shortHash))
	require.Equal(t, 3, rig.client.requests(), "the rename during the first read must also be confirmed")
}

func TestOldRenameReadWithoutMaindataStillInvalidatesDerivedCaches(t *testing.T) {
	t.Parallel()
	rig := newFilesModeRig(longHash)
	rig.store(longHash, new(FilesPrint(seededTorrent(longHash))), 0)
	delete(rig.client.maindata, longHash)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	rig.sm.noteRename(ctx, 1, testHash(longHash), ChangeRenameFile, seededFiles()[0].Name, "Show.S01/pilot.mkv")
	require.Empty(t, rig.fm.cached, "a completed rename must clear the cache even when the caller has disconnected")
	var forgotten []string
	read := FileListRead{OnStale: func(_ int, hash string) { forgotten = append(forgotten, hash) }}
	require.Equal(t, seededFiles(), rig.read(t, read, longHash)[longHash])
	require.Equal(t, []string{longHash}, forgotten)
	require.Empty(t, rig.fm.cached)
}

func TestPendingRenamesKeepOnlyUnchangedTorrentsInTheCache(t *testing.T) {
	t.Parallel()
	rig := newFilesModeRig(longHash, shortHash)
	hash := testHash(longHash)
	rig.sm.noteRename(t.Context(), 1, hash, ChangeRenameFolder, "Show.S01/CD1", "Show.S01/CD1/archive")
	rig.sm.noteRename(t.Context(), 1, hash, ChangeRenameFile, "Show.S01/b.mkv", "Show.S01/c.mkv")

	rig.client.files[longHash] = qbt.TorrentFiles{{Name: "Show.S01/CD1/archive/one.mkv"}, {Name: "Show.S01/CD1/two.mkv"}, {Name: "Show.S01/c.mkv"}}
	read := FileListRead{Freshness: FilesByAge(24 * time.Hour)}
	rig.read(t, read, longHash, shortHash)
	require.Equal(t, seededFiles(), rig.fm.cached[shortHash])
	require.NotContains(t, rig.fm.cached, longHash, "only one file of the folder has moved")

	rig.client.files[longHash][1].Name = "Show.S01/CD1/archive/two.mkv"
	rig.read(t, read, longHash, shortHash)
	require.Equal(t, rig.client.files[longHash], rig.fm.cached[longHash])
	require.Equal(t, 3, rig.client.requests())
}

func TestRenameBackCanCacheTheOriginalPath(t *testing.T) {
	t.Parallel()
	rig := newFilesModeRig(longHash)
	original := seededFiles()[0].Name
	const intermediate = "Show.S01/pilot.mkv"
	rig.sm.noteRename(t.Context(), 1, testHash(longHash), ChangeRenameFile, original, intermediate)
	rig.sm.noteRename(t.Context(), 1, testHash(longHash), ChangeRenameFile, intermediate, original)
	rig.client.files[longHash] = qbt.TorrentFiles{{Name: intermediate}}
	rig.read(t, FileListRead{}, longHash)
	rig.client.files[longHash] = seededFiles()
	require.Equal(t, seededFiles(), rig.read(t, FileListRead{}, longHash)[longHash])
	require.Equal(t, seededFiles(), rig.fm.cached[longHash])
}

func TestFolderMoveStillWaitsForItsFileRename(t *testing.T) {
	t.Parallel()
	rig := newFilesModeRig(longHash)
	hash := testHash(longHash)
	rig.sm.noteRename(t.Context(), 1, hash, ChangeRenameFile, "A/old.mkv", "A/new.mkv")
	rig.sm.noteRename(t.Context(), 1, hash, ChangeRenameFolder, "A", "B")
	read := FileListRead{Freshness: FilesUntilChanged()}
	for _, name := range []string{"A/old.mkv", "B/old.mkv", "B/new.mkv"} {
		rig.client.files[longHash] = qbt.TorrentFiles{{Name: name}, {Name: "B/other.mkv"}}
		require.Equal(t, rig.client.files[longHash], rig.read(t, read, longHash)[longHash])
	}
	require.Equal(t, rig.client.files[longHash], rig.fm.cached[longHash])
}

func TestNestedFolderMovesCacheOnlyTheFinalList(t *testing.T) {
	t.Parallel()
	for _, tt := range []struct {
		dest  string
		reads []string
	}{
		{"A/other", []string{"A", "A/archive", "A/other"}},
		{"A", []string{"A/archive", "A"}},
	} {
		t.Run(tt.dest, func(t *testing.T) {
			rig := newFilesModeRig(longHash)
			hash := testHash(longHash)
			rig.sm.noteRename(t.Context(), 1, hash, ChangeRenameFolder, "A", "A/archive")
			rig.sm.noteRename(t.Context(), 1, hash, ChangeRenameFolder, "A/archive", tt.dest)
			read := FileListRead{Freshness: FilesUntilChanged()}
			for _, folder := range tt.reads {
				rig.client.files[longHash] = qbt.TorrentFiles{{Name: folder + "/old.mkv"}, {Name: tt.dest + "/moved.mkv"}}
				require.Equal(t, rig.client.files[longHash], rig.read(t, read, longHash)[longHash])
			}
			require.Equal(t, rig.client.files[longHash], rig.fm.cached[longHash])
		})
	}
}

func TestSlowRenameDoesNotExpireBeforeTheNewPathAppears(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		rig := newFilesModeRig(longHash)
		renamed := qbt.TorrentFiles{{Name: "Show.S01/pilot.mkv", Size: 2048}}
		rig.sm.noteRename(t.Context(), 1, testHash(longHash), ChangeRenameFile, seededFiles()[0].Name, renamed[0].Name)
		read := FileListRead{Freshness: FilesUntilChanged()}
		time.Sleep(time.Hour)
		synctest.Wait()
		require.Equal(t, seededFiles(), rig.read(t, read, longHash)[longHash])
		rig.client.files[longHash] = renamed
		require.Equal(t, renamed, rig.read(t, read, longHash)[longHash])
		require.Empty(t, rig.sm.filesInvalidations.renames)
	})
}

func TestRemovalClearsOnlyTheAffectedPendingRenames(t *testing.T) {
	t.Parallel()
	pool := setupTestPool(t)
	defer pool.Close()
	client := &Client{instanceID: 1}
	pool.mu.Lock()
	pool.clients[1] = client
	pool.mu.Unlock()
	sm := NewSyncManager(pool, nil)
	sm.SetFilesManager(&stubFilesManager{})
	for _, key := range []filesInvalidationKey{{1, longHash}, {1, shortHash}, {2, longHash}} {
		sm.noteRename(t.Context(), key.instanceID, testHash(key.hash), ChangeRenameFile, "old.mkv", "new.mkv")
	}

	client.dispatchSyncUpdate(qbt.SyncUpdate{Changes: qbt.MainDataChanges{TorrentsRemoved: []string{longHash}}})
	require.NotContains(t, sm.filesInvalidations.renames, filesInvalidationKey{1, longHash})
	require.Contains(t, sm.filesInvalidations.renames, filesInvalidationKey{1, shortHash})
	pool.RemoveClient(1)
	require.Len(t, sm.filesInvalidations.renames, 1)
	require.Contains(t, sm.filesInvalidations.renames, filesInvalidationKey{2, longHash})
}

type failingRenameCache struct {
	*stubFilesManager
	failWrite bool
}

func (fm *failingRenameCache) InvalidateCache(context.Context, int, []string) error {
	return errors.New("delete failed")
}

func (fm *failingRenameCache) CacheFilesBatch(ctx context.Context, instanceID int, writes map[string]CachedFilesWrite) error {
	if fm.failWrite {
		return errors.New("write failed")
	}
	return fm.stubFilesManager.CacheFilesBatch(ctx, instanceID, writes)
}

func TestOldCacheRowAfterFailedRenameInvalidation(t *testing.T) {
	t.Parallel()
	rig := newFilesModeRig(longHash)
	cache := &failingRenameCache{stubFilesManager: rig.fm, failWrite: true}
	rig.useFilesManager(cache)
	rig.store(longHash, new(FilesPrint(seededTorrent(longHash))), 0)
	newFiles := qbt.TorrentFiles{{Name: "Show.S01/pilot.mkv", Size: 2048}}
	rig.sm.noteRename(t.Context(), 1, testHash(longHash), ChangeRenameFile, seededFiles()[0].Name, newFiles[0].Name)
	rig.client.files[longHash] = newFiles

	require.Equal(t, newFiles, rig.read(t, FileListRead{Freshness: FilesFresh()}, longHash)[longHash])
	cache.failWrite = false
	require.Equal(t, newFiles, rig.read(t, FileListRead{Freshness: FilesUntilChanged()}, longHash)[longHash])
	require.Equal(t, newFiles, rig.read(t, FileListRead{}, longHash)[longHash])
	require.Equal(t, 2, rig.client.requests())
}
