// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"fmt"

	"github.com/rs/zerolog/log"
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
	torrents := hashStrings(change.Hashes)
	var folders FolderCleanupBatch
	if change.Kind.cleansFolders() {
		folders = sm.PrepareFolderCleanup(ctx, instanceID, change)
	}
	if steps.delete {
		sm.noteDelete(instanceID, torrents, actor)
	}

	sent, err := sm.send(ctx, instanceID, client, change, torrents, steps.files, call.send)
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
	sm.dropChangeFiles(ctx, instanceID, change, torrents, steps.files)
	if steps.preferences {
		client.InvalidateAppPreferencesCache()
	}
	sm.syncAfterModification(instanceID, client, change.Kind.String())
	return nil
}

func (sm *SyncManager) send(ctx context.Context, instanceID int, client *Client, change Change, torrents []string, files filesStep,
	send func(ctx context.Context, client *Client) (Sent, error),
) (sent Sent, err error) {
	defer func() {
		sm.noteEdit(instanceID)
		if err != nil || !sent.Accepted {
			sm.dropChangeFiles(ctx, instanceID, change, torrents, files.afterFailure())
		}
	}()
	return send(ctx, client)
}

func (s filesStep) afterFailure() filesStep {
	if s == filesRenameNote {
		return filesDropWithNotice
	}
	return s
}

const filesDropWarnings = 10

func (sm *SyncManager) dropChangeFiles(ctx context.Context, instanceID int, change Change, hashes []string, step filesStep) {
	if step == filesKept || len(hashes) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), filesDropTimeout)
	defer cancel()
	var rename fileRename
	if step == filesRenameNote {
		rename = fileRename{change.Kind, change.OldPath, change.NewPath}
	}
	err := sm.dropCachedFiles(ctx, instanceID, hashes, rename)
	if step != filesDrop {
		for _, hash := range hashes {
			sm.notifyFilesChanged(instanceID, hash)
		}
	}
	if err == nil {
		return
	}
	for i, hash := range hashes {
		line := log.Trace()
		if i < filesDropWarnings {
			line = log.Warn()
		}
		line.Err(err).Int("instanceID", instanceID).Stringer("change", change.Kind).Str("hash", hash).
			Msg("Failed to drop the cached file list of a torrent after a write")
	}
	log.Warn().Err(err).Int("instanceID", instanceID).Stringer("change", change.Kind).
		Int("failed", len(hashes)).Int("torrents", len(hashes)).
		Msg("Failed to drop the cached file lists of a write")
}
