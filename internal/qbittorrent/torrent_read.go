// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"errors"
	"fmt"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/qbittorrent/syncowner"
	"github.com/autobrr/qui/pkg/infohash"
)

type TorrentRead struct {
	TorrentRefFilter
	Freshness     TorrentFreshness
	PendingStates bool
}

type torrentFreshnessKind uint8

const (
	torrentsCached torrentFreshnessKind = iota
	torrentsRidingSyncs
	torrentsByAge
	torrentsFresh
)

type TorrentFreshness struct {
	kind   torrentFreshnessKind
	maxAge time.Duration
}

func TorrentsCached() TorrentFreshness { return TorrentFreshness{} }

func TorrentsRidingSyncs() TorrentFreshness {
	return TorrentFreshness{kind: torrentsRidingSyncs}
}

func TorrentsFresh() TorrentFreshness {
	return TorrentFreshness{kind: torrentsFresh}
}

func TorrentsByAge(maxAge time.Duration) TorrentFreshness {
	return TorrentFreshness{kind: torrentsByAge, maxAge: maxAge}
}

type torrentSnapshot struct {
	client   *Client
	owner    *syncowner.Owner
	snapshot *qbt.SyncSnapshot
}

func (sm *SyncManager) torrentSnapshot(ctx context.Context, instanceID int, freshness TorrentFreshness, instanceName *string) (torrentSnapshot, error) {
	var source torrentSnapshot
	var err error
	if freshness.kind == torrentsRidingSyncs {
		source, err = sm.ridingSnapshot(ctx, instanceID)
		if err != nil {
			return torrentSnapshot{}, err
		}
	}
	if instanceName != nil {
		*instanceName, err = sm.lookupInstanceName(ctx, instanceID)
		if err != nil {
			return torrentSnapshot{}, err
		}
		if source.client == nil && ctx.Err() != nil {
			return torrentSnapshot{}, ctx.Err()
		}
	}
	if source.client != nil {
		return source, nil
	}

	client, owner, err := sm.getClientAndSyncManager(ctx, instanceID)
	if err != nil {
		return torrentSnapshot{}, err
	}
	switch freshness.kind {
	case torrentsCached, torrentsRidingSyncs:
		return torrentSnapshot{client, owner, owner.Snapshot()}, nil
	case torrentsByAge:
		if freshness.maxAge == 0 || time.Since(owner.LastSuccessfulSyncTime()) > freshness.maxAge {
			if err := owner.Sync(ctx); err != nil {
				return torrentSnapshot{}, fmt.Errorf("refresh maindata: %w", err)
			}
		}
	case torrentsFresh:
		if err := syncNextComplete(ctx, owner); err != nil {
			return torrentSnapshot{}, err
		}
	}
	return torrentSnapshot{client, owner, owner.SnapshotUnchecked()}, nil
}

func syncNextComplete(ctx context.Context, owner *syncowner.Owner) error {
	if err := owner.SyncNext(ctx); err != nil {
		return fmt.Errorf("refresh maindata: %w", err)
	}
	if !owner.LeftOutTorrents(owner.SnapshotUnchecked()) {
		return nil
	}
	if err := owner.SyncNext(ctx); err != nil {
		return fmt.Errorf("refresh maindata after an update that left out new torrents: %w", err)
	}
	if owner.LeftOutTorrents(owner.SnapshotUnchecked()) {
		return errors.New("refresh maindata: the full update after an update that left out new torrents left out torrents too")
	}
	return nil
}

func (sm *SyncManager) TorrentRefs(ctx context.Context, instanceID int, read TorrentRead) ([]*qbt.Torrent, error) {
	refs, _, err := sm.torrentRefs(ctx, instanceID, read, false)
	return refs, err
}

func (sm *SyncManager) torrentRefs(ctx context.Context, instanceID int, read TorrentRead, withTrackers bool) ([]*qbt.Torrent, TrackerLookup, error) {
	source, err := sm.torrentSnapshot(ctx, instanceID, read.Freshness, nil)
	if err != nil {
		return nil, nil, err
	}
	var lookup TrackerLookup
	if withTrackers && source.client.Supports(CapTrackerHealth) {
		source.snapshot, lookup = snapshotWithTrackers(source.owner)
	}
	refs := sm.selectRefs(instanceID, read.TorrentRefFilter, source.snapshot)
	if read.PendingStates && source.snapshot != nil {
		sm.applyPendingStates(instanceID, source, read.Freshness, refs)
	}
	return refs, lookup, nil
}

func (sm *SyncManager) TorrentRefsByHash(ctx context.Context, instanceID int, hashes []infohash.Hash, freshness TorrentFreshness) ([]*qbt.Torrent, error) {
	source, err := sm.torrentSnapshot(ctx, instanceID, freshness, nil)
	if err != nil {
		return nil, err
	}
	return NewHashIndex(source.snapshot).Torrents(hashes), nil
}

func FirstTorrent(found []*qbt.Torrent) (*qbt.Torrent, bool) {
	for _, torrent := range found {
		if torrent != nil {
			return new(*torrent), true
		}
	}
	return nil, false
}

func (sm *SyncManager) TorrentRows(ctx context.Context, instanceID int, freshness TorrentFreshness) ([]CrossInstanceTorrentView, error) {
	var name string
	source, err := sm.torrentSnapshot(ctx, instanceID, freshness, &name)
	if err != nil {
		return nil, err
	}
	return sm.instanceTorrentViews(source.client, instanceID, name, source.snapshot), nil
}
