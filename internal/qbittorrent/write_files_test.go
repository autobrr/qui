// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"

	"github.com/autobrr/qui/pkg/infohash"
)

func noteRename(ctx context.Context, sm *SyncManager, instanceID int, hash infohash.Hash, kind ChangeKind, oldPath, newPath string) {
	torrents := writeTorrents{hashes: []string{hash.String()}}
	sm.dropChangeFiles(ctx, instanceID, Change{Kind: kind, OldPath: oldPath, NewPath: newPath}, torrents, filesRenameNote)
}

func dropFiles(ctx context.Context, sm *SyncManager, instanceID int, hash string) error {
	id := testHash(hash).String()
	defer sm.notifyFilesChanged(instanceID, id)
	return sm.dropCachedFiles(ctx, instanceID, []string{id}, fileRename{})
}
