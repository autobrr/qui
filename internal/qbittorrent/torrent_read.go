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
	trackers TrackerLookup
}

type snapshotOptions struct {
	instanceNameOut *string
	withTrackers    bool
	verifySelection bool
}

func (sm *SyncManager) torrentSnapshot(ctx context.Context, instanceID int, freshness TorrentFreshness, opts snapshotOptions) (torrentSnapshot, error) {
	var source torrentSnapshot
	var err error
	if freshness.kind == torrentsRidingSyncs {
		source, err = sm.ridingSnapshot(ctx, instanceID)
		if err != nil {
			return torrentSnapshot{}, err
		}
	}
	if opts.instanceNameOut != nil {
		*opts.instanceNameOut, err = sm.lookupInstanceName(ctx, instanceID)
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

	source.client, source.owner, err = sm.getClientAndSyncManager(ctx, instanceID)
	if err != nil {
		return torrentSnapshot{}, err
	}
	if err := source.read(ctx, freshness, opts); err != nil {
		return torrentSnapshot{}, err
	}
	return source, nil
}

func (s *torrentSnapshot) read(ctx context.Context, freshness TorrentFreshness, opts snapshotOptions) error {
	refresh := s.owner.Sync
	switch freshness.kind {
	case torrentsCached, torrentsRidingSyncs:
		s.snapshot = s.owner.Snapshot()
		return nil
	case torrentsByAge:
		if freshness.maxAge != 0 && time.Since(s.owner.LastSuccessfulSyncTime()) <= freshness.maxAge {
			if s.load(opts.withTrackers, opts.verifySelection) {
				return nil
			}
		}
	case torrentsFresh:
		refresh = s.owner.SyncNext
	}

	if err := refresh(ctx); err != nil {
		return fmt.Errorf("refresh maindata: %w", err)
	}
	if s.load(opts.withTrackers, true) {
		return nil
	}
	if err := refresh(ctx); err != nil {
		return fmt.Errorf("refresh maindata after an update that left out new torrents: %w", err)
	}
	if !s.load(opts.withTrackers, true) {
		return errors.New("refresh maindata: the full update after an update that left out new torrents left out torrents too")
	}
	return nil
}

func (s *torrentSnapshot) load(withTrackers, requireComplete bool) bool {
	for {
		s.snapshot = s.owner.SnapshotUnchecked()
		if requireComplete && s.owner.LeftOutTorrents(s.snapshot) {
			return false
		}
		if !withTrackers || s.snapshot == nil || !s.client.Supports(CapTrackerHealth) {
			return true
		}
		trackers := s.owner.GetTrackersUnchecked()
		if s.snapshot != s.owner.SnapshotUnchecked() {
			continue
		}
		if len(trackers) != 0 {
			s.trackers = buildTrackerURLLookup(trackers, s.snapshot.Len())
		}
		return true
	}
}

func (sm *SyncManager) TorrentRefs(ctx context.Context, instanceID int, read TorrentRead) ([]*qbt.Torrent, error) {
	refs, _, err := sm.torrentRefs(ctx, instanceID, read, false)
	return refs, err
}

func (sm *SyncManager) torrentRefs(ctx context.Context, instanceID int, read TorrentRead, withTrackers bool) ([]*qbt.Torrent, TrackerLookup, error) {
	source, err := sm.torrentSnapshot(ctx, instanceID, read.Freshness, snapshotOptions{withTrackers: withTrackers})
	if err != nil {
		return nil, nil, err
	}
	refs := sm.selectRefs(instanceID, read.TorrentRefFilter, source.snapshot)
	if read.PendingStates && source.snapshot != nil {
		sm.applyPendingStates(instanceID, source, read.Freshness, refs)
	}
	return refs, source.trackers, nil
}

func (sm *SyncManager) TorrentRefsByHash(ctx context.Context, instanceID int, hashes []infohash.Hash, freshness TorrentFreshness) ([]*qbt.Torrent, error) {
	source, err := sm.torrentSnapshot(ctx, instanceID, freshness, snapshotOptions{})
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
	source, err := sm.torrentSnapshot(ctx, instanceID, freshness, snapshotOptions{instanceNameOut: &name})
	if err != nil {
		return nil, err
	}
	return sm.instanceTorrentViews(source.client, instanceID, name, source.snapshot), nil
}
