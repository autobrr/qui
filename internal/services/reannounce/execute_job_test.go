// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package reannounce

import (
	"context"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func newJobTestService(t *testing.T) (*Service, int, string) {
	t.Helper()
	hash := strings.Repeat("b", 40)
	now := time.Now()
	torrents := map[string]qbt.Torrent{hash: {
		Hash: hash, Name: "Synthetic seed", State: qbt.TorrentStateStalledUp, AddedOn: now.Unix() - 60,
		Trackers: []qbt.TorrentTracker{{Url: "https://tracker.test/announce", Status: qbt.TrackerStatusNotWorking}},
	}}
	svc, instanceID, _ := newScanTestService(t, "2.11.4", torrents)
	svc.now = func() time.Time { return now }
	settings := models.DefaultInstanceReannounceSettings(instanceID)
	settings.Enabled = true
	settings.MonitorAll = true
	svc.settingsCache = NewSettingsCache(nil)
	svc.settingsCache.Replace(settings)
	return svc, instanceID, hash
}

func jobEnd(t *testing.T, svc *Service, instanceID int) ActivityEvent {
	t.Helper()
	var ends []ActivityEvent
	for _, event := range svc.GetActivity(instanceID, 0) {
		if event.Outcome != ActivityOutcomeStarted {
			ends = append(ends, event)
		}
	}
	require.Len(t, ends, 1)
	return ends[0]
}

func TestExecuteJob_RunsEveryRetryAndSaysWhenTheyRunOut(t *testing.T) {
	svc, instanceID, hash := newJobTestService(t)
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		svc.executeJob(t.Context(), instanceID, hash, "Synthetic seed", "tracker.test")
		require.Equal(t, 51*7*time.Second, time.Since(start), "the job waits out each of the 50 default retries and reads the result of the last")
		event := jobEnd(t, svc, instanceID)
		require.Equal(t, ActivityOutcomeFailed, event.Outcome)
		require.Equal(t, "reannounce failed: no working tracker after 50 retries", event.Reason)
	})
}

func TestExecuteJob_StopsWhenTheParentContextEnds(t *testing.T) {
	svc, instanceID, hash := newJobTestService(t)
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})
		start := time.Now()
		go func() {
			svc.executeJob(ctx, instanceID, hash, "Synthetic seed", "tracker.test")
			close(done)
		}()
		time.Sleep(time.Minute)
		synctest.Wait()
		cancel()
		<-done
		require.Equal(t, time.Minute, time.Since(start), "the job ends with the parent context")
		event := jobEnd(t, svc, instanceID)
		require.Equal(t, ActivityOutcomeFailed, event.Outcome)
		require.Equal(t, "reannounce failed: context canceled", event.Reason)
	})
}

func TestJobDeadline_LeavesRoomForEveryRetry(t *testing.T) {
	for _, tc := range []struct {
		name            string
		maxRetries      int
		intervalSeconds int
		want            time.Duration
	}{
		{name: "defaults", maxRetries: 50, intervalSeconds: 7, want: 51*17*time.Second + 5*time.Minute},
		{name: "most retries and a long interval", maxRetries: 50, intervalSeconds: 3600, want: 51*(time.Hour+10*time.Second) + 5*time.Minute},
		{name: "one retry", maxRetries: 1, intervalSeconds: 5, want: 2*15*time.Second + 5*time.Minute},
	} {
		t.Run(tc.name, func(t *testing.T) {
			settings := &models.InstanceReannounceSettings{MaxRetries: tc.maxRetries, ReannounceIntervalSeconds: tc.intervalSeconds}
			deadline := jobDeadline(settings)
			require.Equal(t, tc.want, deadline)
			require.Greater(t, deadline, time.Duration(tc.maxRetries+1)*time.Duration(tc.intervalSeconds)*time.Second)
		})
	}
}
