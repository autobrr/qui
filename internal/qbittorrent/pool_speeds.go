// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"maps"
	"slices"
	"time"
)

type SyncedSpeed struct {
	InstanceID int
	SyncedAt   time.Time
	Up, Down   int64
}

func (cp *ClientPool) SyncedSpeeds() []SyncedSpeed {
	cp.mu.RLock()
	clients := slices.Collect(maps.Values(cp.clients))
	cp.mu.RUnlock()

	speeds := make([]SyncedSpeed, 0, len(clients))
	for _, client := range clients {
		syncedAt := client.SnapshotFreshThrough()
		state := client.GetCachedServerState()
		if syncedAt.IsZero() || state == nil {
			continue
		}
		speeds = append(speeds, SyncedSpeed{InstanceID: client.GetInstanceID(), SyncedAt: syncedAt, Up: state.UpInfoSpeed, Down: state.DlInfoSpeed})
	}
	return speeds
}
