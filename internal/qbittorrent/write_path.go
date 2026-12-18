// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"fmt"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/pkg/infohash"
)

type Sent struct {
	Accepted bool
}

type filesStep uint8

const (
	filesKept filesStep = iota
	filesDrop
	filesDropWithNotice
	filesRenameNote
)

type trackerHealthStep uint8

const (
	trackerHealthKept trackerHealthStep = iota
	trackerHealthEdited
)

type afterWrite struct {
	files         filesStep
	trackerHealth trackerHealthStep
	delete        bool
	preferences   bool
}

func (k ChangeKind) afterWrite() afterWrite {
	switch k {
	case ChangeDelete, ChangeDeleteWithFiles:
		return afterWrite{files: filesDropWithNotice, trackerHealth: trackerHealthEdited, delete: true}
	case ChangeSetLocation, ChangeFilePriority:
		return afterWrite{files: filesDrop}
	case ChangeRenameFile, ChangeRenameFolder:
		return afterWrite{files: filesRenameNote}
	case ChangeSetPreferences:
		return afterWrite{preferences: true}
	case ChangeSetSavePath, ChangeSetDownloadPath, ChangeSetCategory, ChangeAutoTMMOn, ChangeAutoTMMOff,
		ChangeRenameTorrent, ChangeEditCategory, ChangeRemoveCategories:
		return afterWrite{}
	}
	return afterWrite{}
}

func (a afterWrite) readsTorrents() bool {
	return a.files != filesKept || a.trackerHealth != trackerHealthKept || a.delete
}

func (c Change) gated() bool {
	return c.Kind != ChangeSetPreferences || c.DefaultPaths.set()
}

type writeCall struct {
	check func(ctx context.Context, client *Client) (Change, error)
	send  func(ctx context.Context, client *Client) (Sent, error)
}

func (sm *SyncManager) write(ctx context.Context, instanceID int, change Change, actor Actor, call writeCall) error {
	if change.gated() {
		release, err := sm.passGate(ctx, instanceID, change, actor)
		if err != nil {
			return err
		}
		defer release()
	}
	client, err := sm.clientPool.GetClient(ctx, instanceID)
	if err != nil {
		return fmt.Errorf("failed to get client: %w", err)
	}
	if call.check != nil {
		if change, err = call.check(ctx, client); err != nil {
			return err
		}
	}

	steps := change.Kind.afterWrite()
	var torrents []string
	if steps.readsTorrents() {
		torrents = sm.changeTorrents(ctx, instanceID, change)
	}
	var folders FolderCleanupBatch
	if change.Kind.cleansFolders() {
		folders = sm.PrepareFolderCleanup(ctx, instanceID, change)
	}
	if steps.delete {
		sm.noteDelete(instanceID, torrents, actor)
	}

	sent, err := call.send(ctx, client)
	if err != nil || !sent.Accepted {
		return err
	}

	folders.Queue()
	if steps.trackerHealth == trackerHealthEdited {
		sm.clearTrackerHealthAndRefetch(ctx, instanceID, torrents)
	}
	if steps.delete {
		sm.removeHashFromAllTrackerMappings(instanceID, torrents)
	}
	sm.dropChangeFiles(ctx, instanceID, change, steps.files, torrents)
	if steps.preferences {
		client.InvalidateAppPreferencesCache()
	}
	sm.syncAfterModification(instanceID, client, change.Kind.String())
	return nil
}

func (sm *SyncManager) changeTorrents(ctx context.Context, instanceID int, change Change) []string {
	found, err := sm.TorrentRefsByHash(ctx, instanceID, change.Hashes, TorrentsCached())
	hashes := make([]string, len(change.Hashes))
	for i, hash := range change.Hashes {
		hashes[i] = hash.String()
		if err == nil && found[i] != nil {
			hashes[i] = found[i].Hash
		}
	}
	return hashes
}

func (sm *SyncManager) dropChangeFiles(ctx context.Context, instanceID int, change Change, step filesStep, torrents []string) {
	for _, raw := range torrents {
		hash, err := infohash.Parse(raw)
		if err != nil {
			continue
		}
		switch step {
		case filesKept:
			return
		case filesDrop:
			err = sm.dropCachedFiles(ctx, instanceID, hash, fileRename{})
		case filesDropWithNotice:
			err = sm.InvalidateFileCache(ctx, instanceID, hash)
		case filesRenameNote:
			sm.NoteFileRename(ctx, instanceID, hash, change.Kind, change.OldPath, change.NewPath)
		}
		if err != nil {
			log.Warn().Err(err).Int("instanceID", instanceID).Str("hash", hash.String()).
				Msg(filesDropFailure(change.Kind))
		}
	}
}

func filesDropFailure(kind ChangeKind) string {
	switch kind {
	case ChangeSetLocation:
		return "Failed to invalidate file cache after location change"
	case ChangeFilePriority:
		return "Failed to invalidate file cache after priority change"
	default:
		return "Failed to invalidate file cache after torrent deletion"
	}
}
