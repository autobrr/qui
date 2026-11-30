// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"slices"

	"github.com/autobrr/qui/pkg/infohash"
)

type TorrentHolds interface {
	Hold(instanceID int, hash infohash.Hash) error
}

func (sm *SyncManager) CheckHeld(ctx context.Context, holds TorrentHolds, instanceID int, requested []infohash.Hash) (heldErr, verifyErr error) {
	if err := holdAny(holds, instanceID, requested); err != nil || len(requested) == 0 {
		return err, nil
	}

	filter := TorrentRefFilter{Hashes: requested, WithHelperTorrents: true}
	torrents, err := sm.GetTorrentRefs(ctx, instanceID, filter)
	if err == nil {
		found := TorrentHashes(torrents)
		if holdErr := holdAny(holds, instanceID, found.Hashes()); holdErr != nil {
			return holdErr, nil
		}
		filter.Hashes = slices.DeleteFunc(slices.Clone(requested), found.Has)
		if len(filter.Hashes) == 0 {
			return nil, nil
		}
	}

	fresh, err := sm.GetTorrentRefsFresh(ctx, instanceID, filter)
	if err != nil {
		return nil, err
	}
	return holdAny(holds, instanceID, TorrentHashes(fresh).Hashes()), nil
}

func holdAny(holds TorrentHolds, instanceID int, hashes []infohash.Hash) error {
	for _, hash := range hashes {
		if err := holds.Hold(instanceID, hash); err != nil {
			return err
		}
	}
	return nil
}
