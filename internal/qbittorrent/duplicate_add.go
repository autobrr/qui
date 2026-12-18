// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"errors"
	"fmt"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/pkg/infohash"
)

type DuplicateTorrentError struct {
	Existing *qbt.Torrent
	err      error
}

func (e *DuplicateTorrentError) Error() string {
	return fmt.Sprintf("Already in qBittorrent as %q", e.Existing.Name)
}

func (e *DuplicateTorrentError) Unwrap() error {
	return e.err
}

func (sm *SyncManager) nameDuplicate(ctx context.Context, instanceID int, err error, read func() ([]infohash.Hash, error)) error {
	if !errors.Is(err, qbt.ErrTorrentAddFailed) {
		return err
	}
	hashes, readErr := read()
	if readErr != nil {
		return err
	}
	existing, found, lookupErr := sm.HasTorrentByAnyHash(ctx, instanceID, hashes)
	if lookupErr == nil && !found {
		if _, syncErr := sm.syncFresh(ctx, instanceID); syncErr == nil {
			existing, found, lookupErr = sm.HasTorrentByAnyHash(ctx, instanceID, hashes)
		}
	}
	if lookupErr != nil || !found {
		return err
	}
	return &DuplicateTorrentError{Existing: existing, err: err}
}
