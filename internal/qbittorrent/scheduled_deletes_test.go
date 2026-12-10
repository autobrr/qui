// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/assert"
)

func TestScheduledDeleteShowsOnlyOnTheTorrentThatWasScheduled(t *testing.T) {
	row := &ScheduledDeleteRow{SeedingTimeSeconds: 604800}
	schedules := map[string]ScheduledDelete{"aaaa": {AddedOn: 1700000000, Row: row}}

	assert.Same(t, row, scheduledDeleteOf(schedules, &qbt.Torrent{Hash: "aaaa", AddedOn: 1700000000}))
	assert.Nil(t, scheduledDeleteOf(schedules, &qbt.Torrent{Hash: "aaaa", AddedOn: 1700000500}), "the same hash added again later")
	assert.Nil(t, scheduledDeleteOf(schedules, &qbt.Torrent{Hash: "bbbb", AddedOn: 1700000000}))
}
