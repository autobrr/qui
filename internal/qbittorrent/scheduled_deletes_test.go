// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestScheduledDeleteShowsOnlyOnTheTorrentThatWasScheduled(t *testing.T) {
	row := &ScheduledDeleteRow{SeedingTimeSeconds: 604800}
	schedules := map[string]ScheduledDelete{"abcdef0123456789abcdef0123456789abcdef01": {AddedOn: 1700000000, Row: row}}

	assert.Same(t, row, scheduledDeleteOf(schedules, &qbt.Torrent{Hash: "abcdef0123456789abcdef0123456789abcdef01", AddedOn: 1700000000}))
	assert.Nil(t, scheduledDeleteOf(schedules, &qbt.Torrent{Hash: "abcdef0123456789abcdef0123456789abcdef01", AddedOn: 1700000500}), "the same hash added again later")
	assert.Nil(t, scheduledDeleteOf(schedules, &qbt.Torrent{Hash: "abcdef0123456789abcdef0123456789abcdef02", AddedOn: 1700000000}))
}

type fixedSchedules map[string]ScheduledDelete

func (s fixedSchedules) ScheduledDeletes(int) map[string]ScheduledDelete { return s }

func (fixedSchedules) OnChange(func(instanceID int)) {}

func TestScheduledDeleteCountHoldsOnlyTheTorrentsThatWereScheduled(t *testing.T) {
	const (
		scheduled = "5ced0000000000000000000000000000000000a1"
		second    = "5ced0000000000000000000000000000000000d4"
		readded   = "5ced0000000000000000000000000000000000b2"
		plain     = "5ced0000000000000000000000000000000000c3"
	)
	snapshot := snapshotFromMaindata(t, `{"rid":1,"full_update":true,"torrents":{
		"`+scheduled+`":{"name":"Quiet.Harbor.2024.1080p.WEB-DL-GRP","added_on":1700000100},
		"`+readded+`":{"name":"Amber.Fields.2023.2160p.WEB-DL-GRP","added_on":1700000900},
		"`+plain+`":{"name":"Still.Water.2022.1080p.BluRay-GRP","added_on":1700000300},
		"`+second+`":{"name":"Low.Tide.2021.720p.HDTV-GRP","added_on":1700000400}
	}}`)
	row := &ScheduledDeleteRow{SeedingTimeSeconds: 3600}
	base := &TorrentCounts{Status: map[string]int{"all": 4}}

	off := NewSyncManager(nil, nil)
	require.NotContains(t, off.withScheduledDeleteCount(base, 1, snapshot).Status, scheduledDeleteStatus, "the feature is off")

	on := NewSyncManager(nil, nil)
	on.SetScheduledDeletes(fixedSchedules{
		scheduled: {AddedOn: 1700000100, Row: row},
		readded:   {AddedOn: 1700000200, Row: row},
		second:    {AddedOn: 1700000400, Row: row},
	})
	counts := on.withScheduledDeleteCount(base, 1, snapshot)
	require.Equal(t, 2, counts.Status[scheduledDeleteStatus], "a torrent added again with the same hash has no schedule")
	require.Equal(t, 4, counts.Status["all"])
	require.NotContains(t, base.Status, scheduledDeleteStatus, "the cached counts stay as they were")
}
