// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package sse

import (
	"testing"
	"testing/synctest"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
)

type changingSchedules struct {
	notify func(instanceID int)
}

func (s *changingSchedules) ScheduledDeletes(int) map[string]qbittorrent.ScheduledDelete { return nil }

func (s *changingSchedules) OnChange(notify func(instanceID int)) { s.notify = notify }

func TestStreamFrameAfterAScheduledDeleteChange(t *testing.T) {
	sm := qbittorrent.NewSyncManager(nil, nil)
	schedules := &changingSchedules{}
	sm.SetScheduledDeletes(schedules)
	synctest.Test(t, func(t *testing.T) {
		provider := &fakeSyncProvider{torrentsResponse: flatRows()}
		manager := newIdleTestManager(t, provider)
		sm.SetSyncEventSink(manager)

		reader := connectPipeStream(t, manager, streamPayload(1, "list"))
		reader.waitForEvent(t, streamEventInit, time.Second)
		synctest.Wait()

		scheduled := flatRows()
		scheduled.Torrents[0].ScheduledDelete = &qbittorrent.ScheduledDeleteRow{SeedingTimeSeconds: 86400}
		provider.mu.Lock()
		provider.torrentsResponse = scheduled
		provider.mu.Unlock()
		schedules.notify(1)

		frame := decodeStreamPayloadData(t, reader.waitForTick(t, time.Second).data)
		require.Equal(t, streamEventDelta, frame.Type)
		require.Equal(t, []string{"a"}, changedHashes(frame))
		require.Equal(t, int64(86400), frame.Data.Torrents[0].ScheduledDelete.SeedingTimeSeconds)
	})
}
