// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"maps"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/pkg/infohash"
)

type ScheduledDeleteRow struct {
	SeedingTimeSeconds int64   `json:"seeding_time_seconds,omitzero"`
	Ratio              float64 `json:"ratio,omitzero"`
	DeleteFiles        bool    `json:"delete_files"`
	BlockCrossSeeds    bool    `json:"block_cross_seeds,omitzero"`
}

type ScheduledDelete struct {
	AddedOn int64
	Row     *ScheduledDeleteRow
}

type ScheduledDeletes interface {
	ScheduledDeletes(instanceID int) map[string]ScheduledDelete
	OnChange(notify func(instanceID int))
}

func (sm *SyncManager) SetScheduledDeletes(schedules ScheduledDeletes) {
	sm.scheduledDeletes.Store(&schedules)
	schedules.OnChange(sm.scheduledDeletesChanged)
}

func (sm *SyncManager) scheduledDeletesChanged(instanceID int) {
	sm.notifyTrackerHealthUpdated(instanceID)
}

func (sm *SyncManager) scheduledDeletesOf(instanceID int) map[string]ScheduledDelete {
	if schedules := sm.scheduledDeletes.Load(); schedules != nil {
		return (*schedules).ScheduledDeletes(instanceID)
	}
	return nil
}

func scheduledDeleteOf(schedules map[string]ScheduledDelete, t *qbt.Torrent) *ScheduledDeleteRow {
	if schedule, ok := schedules[t.Hash]; ok && schedule.AddedOn == t.AddedOn {
		return schedule.Row
	}
	return nil
}

func (sm *SyncManager) withScheduledDeleteCount(counts *TorrentCounts, instanceID int, snapshot *qbt.SyncSnapshot) *TorrentCounts {
	if sm.scheduledDeletes.Load() == nil || counts == nil {
		return counts
	}
	n := 0
	index := NewHashIndex(snapshot)
	schedules := sm.scheduledDeletesOf(instanceID)
	for hash := range schedules {
		id, err := infohash.Parse(hash)
		if err != nil {
			continue
		}
		if t, ok := index.Listed(id); ok && scheduledDeleteOf(schedules, t) != nil {
			n++
		}
	}
	withCount := *counts
	withCount.Status = maps.Clone(counts.Status)
	withCount.Status[scheduledDeleteStatus] = n
	return &withCount
}
