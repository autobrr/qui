// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"path"
	"strings"
	"sync"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/pkg/infohash"
)

func (sm *SyncManager) InvalidateFileCache(ctx context.Context, instanceID int, hash infohash.Hash) error {
	defer sm.notifyFilesChanged(instanceID, hash.String())
	return sm.dropCachedFiles(ctx, instanceID, []string{hash.String()}, fileRename{})
}

func (sm *SyncManager) NoteFileRename(ctx context.Context, instanceID int, hash infohash.Hash, kind ChangeKind, oldPath, newPath string) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), filesDropTimeout)
	defer cancel()
	defer sm.notifyFilesChanged(instanceID, hash.String())
	if err := sm.dropCachedFiles(ctx, instanceID, []string{hash.String()}, fileRename{kind, oldPath, newPath}); err != nil {
		log.Warn().Err(err).Int("instanceID", instanceID).Str("hash", hash.String()).
			Msg("Failed to invalidate file cache after rename")
	}
}

const filesDropTimeout = 30 * time.Second

func (sm *SyncManager) dropCachedFiles(ctx context.Context, instanceID int, hashes []string, rename fileRename) error {
	fm := sm.getFilesManager()
	if fm == nil || len(hashes) == 0 {
		return nil
	}
	f := &sm.filesInvalidations
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, hash := range hashes {
		key := filesInvalidationKey{instanceID, hash}
		f.drop(key)
		if rename.oldPath != "" && rename.newPath != "" {
			f.expectRename(key, rename)
		}
	}
	return fm.InvalidateCache(ctx, instanceID, hashes)
}

type filesInvalidations struct {
	mu      sync.RWMutex
	seq     uint64
	fetches int
	dropped map[filesInvalidationKey]uint64
	renames map[filesInvalidationKey]pendingRenames
}

type filesInvalidationKey struct {
	instanceID int
	hash       string
}

type fileRename struct {
	kind             ChangeKind
	oldPath, newPath string
}

type pendingRenames map[string]bool

func (f *filesInvalidations) expectRename(key filesInvalidationKey, rename fileRename) {
	if f.renames == nil {
		f.renames = make(map[filesInvalidationKey]pendingRenames)
	}
	oldPath, newPath := path.Clean(rename.oldPath), path.Clean(rename.newPath)
	pending := f.renames[key]
	if pending == nil {
		pending = make(pendingRenames)
	} else if rename.kind == ChangeRenameFolder {
		moved := make(pendingRenames, len(pending)+2)
		for name, old := range pending {
			if child, ok := strings.CutPrefix(name, oldPath+"/"); ok {
				moved[newPath+"/"+child] = old
			} else if !strings.HasPrefix(name, newPath+"/") {
				moved[name] = old
			}
		}
		pending = moved
	}
	f.renames[key] = pending
	pending[oldPath] = true
	pending[newPath] = false
}

func (f *filesInvalidations) HandleSyncUpdate(instanceID int, update qbt.SyncUpdate) {
	if len(update.Changes.TorrentsRemoved) == 0 {
		return
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, hash := range update.Changes.TorrentsRemoved {
		f.forgetRename(filesInvalidationKey{instanceID, hash})
	}
}

func (f *filesInvalidations) HandleTrackerHealthUpdated(int) {}

func (f *filesInvalidations) HandleSyncError(int, error) {}

func (f *filesInvalidations) forgetInstance(instanceID int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for key := range f.renames {
		if key.instanceID == instanceID {
			f.forgetRename(key)
		}
	}
}

func (f *filesInvalidations) forgetRename(key filesInvalidationKey) {
	if f.renames[key] != nil {
		delete(f.renames, key)
		f.drop(key)
	}
}

func (p pendingRenames) stillOld(files qbt.TorrentFiles) bool {
	for _, file := range files {
		name := file.Name
		for {
			if old, found := p[name]; found {
				if old {
					return true
				}
				break
			}
			parent, _, ok := strings.CutLast(name, "/")
			if !ok {
				break
			}
			name = parent
		}
	}
	return len(files) == 0
}

func (f *filesInvalidations) skipPendingRenames(instanceID int, cached map[string]qbt.TorrentFiles, missing []string) []string {
	f.mu.RLock()
	defer f.mu.RUnlock()
	if len(f.renames) < len(cached) {
		for key := range f.renames {
			if _, ok := cached[key.hash]; ok && key.instanceID == instanceID {
				delete(cached, key.hash)
				missing = append(missing, key.hash)
			}
		}
		return missing
	}
	for hash := range cached {
		if f.renames[filesInvalidationKey{instanceID, hash}] != nil {
			delete(cached, hash)
			missing = append(missing, hash)
		}
	}
	return missing
}

type fileFetch struct {
	instanceID       int
	hashes           []string
	mark             uint64
	confirmed, stale []filesInvalidationKey
}

func (f *filesInvalidations) mark(instanceID int, hashes []string) fileFetch {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.fetches++
	return fileFetch{instanceID: instanceID, hashes: hashes, mark: f.seq}
}

func (f *filesInvalidations) finishFileFetch(fetch *fileFetch, read FileListRead) {
	f.mu.Lock()
	f.fetches--
	for _, key := range fetch.confirmed {
		if f.dropped[key] <= fetch.mark {
			f.forgetRename(key)
		}
	}
	if f.fetches == 0 {
		clear(f.dropped)
	}
	f.mu.Unlock()
	if read.OnStale != nil {
		for _, key := range fetch.stale {
			read.OnStale(key.instanceID, key.hash)
		}
	}
}

func (f *filesInvalidations) drop(key filesInvalidationKey) {
	f.seq++
	if f.fetches > 0 {
		if f.dropped == nil {
			f.dropped = make(map[filesInvalidationKey]uint64)
		}
		f.dropped[key] = f.seq
	}
}

func (sm *SyncManager) saveFetchedFiles(ctx context.Context, fm FilesManager, fetch *fileFetch, filesByHash map[string]qbt.TorrentFiles, prints map[string]int64) {
	f := &sm.filesInvalidations
	f.mu.RLock()
	defer f.mu.RUnlock()

	writes := make(map[string]CachedFilesWrite)
	for _, hash := range fetch.hashes {
		files, fetched := filesByHash[hash]
		if !fetched {
			continue
		}
		key := filesInvalidationKey{fetch.instanceID, hash}
		pending := f.renames[key]
		if f.dropped[key] > fetch.mark || pending != nil && pending.stillOld(files) {
			fetch.stale = append(fetch.stale, key)
			continue
		}
		if filesPrint, printed := prints[hash]; printed {
			writes[hash] = CachedFilesWrite{Files: files, Print: new(filesPrint)}
			if pending != nil {
				fetch.confirmed = append(fetch.confirmed, key)
			}
		}
	}
	if len(writes) == 0 {
		return
	}
	if err := fm.CacheFilesBatch(context.WithoutCancel(ctx), fetch.instanceID, writes); err != nil {
		fetch.confirmed = nil
		log.Warn().Err(err).Int("instanceID", fetch.instanceID).Int("cached", len(writes)).
			Msg("Failed to cache torrent files batch after fetch")
	}
}
