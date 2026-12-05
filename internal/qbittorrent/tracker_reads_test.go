// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"
)

const unregisteredMessage = "Unregistered torrent"

func (rig *flagsRig) serveInProcess(t *testing.T) {
	t.Helper()
	client, err := rig.sm.clientPool.GetClient(t.Context(), 1)
	require.NoError(t, err)
	serveInProcess(client.api, rig.srv.Config.Handler)
}

func (rig *flagsRig) takeCalls() []string {
	rig.mu.Lock()
	defer rig.mu.Unlock()
	calls := rig.calls
	rig.calls = nil
	return calls
}

func (rig *flagsRig) turnUnregistered(hash string) {
	rig.set(func() {
		rig.torrents[hash].trackers = []qbt.TorrentTracker{
			{Url: "https://error.example.invalid/announce", Status: qbt.TrackerStatusNotWorking, Message: unregisteredMessage},
		}
	})
}

func takeSeen(t *testing.T, seen chan []seenTrackers) []seenTrackers {
	t.Helper()
	select {
	case read := <-seen:
		return read
	default:
		t.Fatal("the read queued nothing")
		return nil
	}
}

func TestReadOfNamedTorrentsShowsUnregisteredBeforeTheNextPass(t *testing.T) {
	t.Parallel()

	rig := newFlagsRig(t)
	rig.pass(t)
	require.Equal(t, TrackerHealthError, rig.health(t)[flagsHashError])

	rig.turnUnregistered(flagsHashError)
	seen := rig.seenQueue()
	rows, err := rig.sm.GetTorrentsWithTrackers(t.Context(), 1, []string{flagsHashError})
	require.NoError(t, err)
	require.Len(t, rows, 1)
	require.Equal(t, unregisteredMessage, rows[0].Trackers[0].Message)

	rig.sm.applySeenTrackers(t.Context(), 1, takeSeen(t, seen)...)
	require.Equal(t, TrackerHealthUnregistered, rig.health(t)[flagsHashError], "the read sets the label before the next pass")
}

func TestReadOfNamedTorrentsReportsEachRowInTheSnapshot(t *testing.T) {
	t.Parallel()

	rig := newFlagsRig(t)
	rig.pass(t)
	const unsynced = "4444444444444444444444444444444444444444"
	rig.set(func() {
		rig.torrents[unsynced] = &flagsTorrent{trackers: []qbt.TorrentTracker{{Url: "https://new.example.invalid/announce", Status: qbt.TrackerStatusOK}}}
	})
	hashes := []string{flagsHashDown, flagsHashHealthy, flagsHashError, unsynced}
	seen := rig.seenQueue()

	rows, err := rig.sm.GetTorrentsWithTrackers(t.Context(), 1, hashes)
	require.NoError(t, err)
	require.Len(t, rows, 4)

	batch := takeSeen(t, seen)
	reported := make([]string, 0, len(batch))
	for _, one := range batch {
		reported = append(reported, one.hash)
	}
	slices.Sort(reported)
	require.Equal(t, []string{flagsHashDown, flagsHashHealthy, flagsHashError}, reported, "a row that the Sync snapshot does not hold is not reported")
}

func TestReadOfNamedTorrentsAsksInBatchesOf100(t *testing.T) {
	t.Parallel()

	rig := newFlagsRig(t)
	hashes := make([]string, 250)
	for i := range hashes {
		hashes[i] = flagsHashHealthy
	}
	_, err := rig.sm.GetTorrentsWithTrackers(t.Context(), 1, hashes)
	require.NoError(t, err)

	var sizes []int
	rig.set(func() {
		for _, request := range rig.requests {
			sizes = append(sizes, len(request))
		}
	})
	require.Equal(t, []int{100, 100, 50}, sizes)
}

func TestReannounceStopsOnAWorkingTracker(t *testing.T) {
	t.Parallel()

	rig := newFlagsRig(t)
	synctest.Test(t, func(t *testing.T) {
		rig.serveInProcess(t)
		start := time.Now()
		require.NoError(t, rig.sm.ReannounceUntilTrackerWorks(t.Context(), 1, flagsHashHealthy, 5, time.Minute))
		require.Equal(t, time.Minute, time.Since(start), "the loop waits the interval before it reads")
		require.Equal(t, []string{"trackers " + flagsHashHealthy}, rig.takeCalls())
	})
}

func TestReannounceStopsAfterTheAttemptCountAndReannouncesBetweenReads(t *testing.T) {
	t.Parallel()

	rig := newFlagsRig(t)
	synctest.Test(t, func(t *testing.T) {
		rig.serveInProcess(t)
		start := time.Now()
		err := rig.sm.ReannounceUntilTrackerWorks(t.Context(), 1, flagsHashError, 3, time.Minute)
		require.ErrorIs(t, err, errNoWorkingTracker)
		require.EqualError(t, err, "no working tracker after 3 retries")
		require.Equal(t, 4*time.Minute, time.Since(start), "the loop waits once more to read the result of the last reannounce")
		read, reannounce := "trackers "+flagsHashError, "reannounce "+flagsHashError
		require.Equal(t, []string{read, reannounce, read, reannounce, read, reannounce, read}, rig.takeCalls())
	})
}

func TestReannounceStopsWhenATrackerStartsWorking(t *testing.T) {
	t.Parallel()

	rig := newFlagsRig(t)
	synctest.Test(t, func(t *testing.T) {
		rig.serveInProcess(t)
		done := make(chan error, 1)
		go func() { done <- rig.sm.ReannounceUntilTrackerWorks(t.Context(), 1, flagsHashError, 5, time.Minute) }()
		time.Sleep(90 * time.Second)
		synctest.Wait()
		rig.set(func() {
			rig.torrents[flagsHashError].trackers = []qbt.TorrentTracker{{Url: "https://error.example.invalid/announce", Status: qbt.TrackerStatusOK}}
		})
		require.NoError(t, <-done)
		read := "trackers " + flagsHashError
		require.Equal(t, []string{read, "reannounce " + flagsHashError, read}, rig.takeCalls())
	})
}

func TestReannounceSucceedsWhenTheLastRetryFixesTheTracker(t *testing.T) {
	t.Parallel()

	rig := newFlagsRig(t)
	synctest.Test(t, func(t *testing.T) {
		rig.serveInProcess(t)
		done := make(chan error, 1)
		go func() { done <- rig.sm.ReannounceUntilTrackerWorks(t.Context(), 1, flagsHashError, 1, time.Minute) }()
		time.Sleep(90 * time.Second)
		synctest.Wait()
		rig.set(func() {
			rig.torrents[flagsHashError].trackers = []qbt.TorrentTracker{{Url: "https://error.example.invalid/announce", Status: qbt.TrackerStatusOK}}
		})
		require.NoError(t, <-done)
		read := "trackers " + flagsHashError
		require.Equal(t, []string{read, "reannounce " + flagsHashError, read}, rig.takeCalls())
	})
}

func TestReannounceReadShowsUnregisteredBeforeTheNextPass(t *testing.T) {
	t.Parallel()

	rig := newFlagsRig(t)
	synctest.Test(t, func(t *testing.T) {
		rig.serveInProcess(t)
		rig.set(func() { rig.torrents[flagsHashError].addedOn = time.Now().Add(-2 * time.Hour).Unix() })
		rig.pass(t)
		require.Equal(t, TrackerHealthError, rig.health(t)[flagsHashError])
		rig.turnUnregistered(flagsHashError)
		seen := rig.seenQueue()
		require.ErrorIs(t, rig.sm.ReannounceUntilTrackerWorks(t.Context(), 1, flagsHashError, 1, time.Minute), errNoWorkingTracker)
		read := "trackers " + flagsHashError
		require.Equal(t, []string{read, "reannounce " + flagsHashError, read}, rig.takeCalls())

		rig.sm.applySeenTrackers(t.Context(), 1, takeSeen(t, seen)...)
		require.Equal(t, TrackerHealthUnregistered, rig.health(t)[flagsHashError], "the read of the loop sets the label before the next pass")
	})
}

func TestReannounceKeepsTheStopRuleOfTheLibrary(t *testing.T) {
	t.Parallel()

	ok := qbt.TorrentTracker{Status: qbt.TrackerStatusOK}
	for _, tc := range []struct {
		name     string
		trackers []qbt.TorrentTracker
		works    bool
	}{
		{name: "a working tracker", trackers: []qbt.TorrentTracker{ok}, works: true},
		{name: "no trackers", works: false},
		{name: "a disabled tracker only", trackers: []qbt.TorrentTracker{{Status: qbt.TrackerStatusDisabled}}, works: false},
		{name: "a working tracker that says unregistered", trackers: []qbt.TorrentTracker{{Status: qbt.TrackerStatusOK, Message: "Torrent not registered"}}, works: false},
		{name: "an unregistered tracker before a working one", trackers: []qbt.TorrentTracker{{Status: qbt.TrackerStatusNotWorking, Message: "torrent not found"}, ok}, works: false},
		{name: "a working tracker before an unregistered one", trackers: []qbt.TorrentTracker{ok, {Status: qbt.TrackerStatusNotWorking, Message: "does not exist"}}, works: true},
		{name: "a failing tracker before a working one", trackers: []qbt.TorrentTracker{{Status: qbt.TrackerStatusNotWorking, Message: "timed out"}, ok}, works: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.works, reannounceTrackerWorks(tc.trackers))
		})
	}
}

func TestReannounceReturnsWhenTheContextEndsDuringAWait(t *testing.T) {
	t.Parallel()

	rig := newFlagsRig(t)
	synctest.Test(t, func(t *testing.T) {
		rig.serveInProcess(t)
		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan error, 1)
		start := time.Now()
		go func() { done <- rig.sm.ReannounceUntilTrackerWorks(ctx, 1, flagsHashError, 5, time.Hour) }()
		time.Sleep(time.Minute)
		synctest.Wait()
		cancel()
		require.ErrorIs(t, <-done, context.Canceled)
		require.Equal(t, time.Minute, time.Since(start), "the wait ends with the context")
		require.Empty(t, rig.takeCalls())
	})
}

func TestAutomationReadShowsUnregisteredBeforeTheNextPassWithNoExtraRequest(t *testing.T) {
	t.Parallel()

	rig := newFlagsRig(t)
	rig.pass(t)
	require.Equal(t, TrackerHealthError, rig.health(t)[flagsHashError])

	rig.turnUnregistered(flagsHashError)
	seen := rig.seenQueue()
	client, err := rig.sm.clientPool.GetClient(t.Context(), 1)
	require.NoError(t, err)
	rig.set(func() { rig.requests = nil })

	lookup, err := rig.sm.TrackerDetails(t.Context(), 1, snapshotTorrents(client.SyncOwner().Snapshot()))
	require.NoError(t, err)
	require.Equal(t, unregisteredMessage, lookup.Trackers(flagsHashError)[0].Message)
	rig.set(func() {
		require.Equal(t, [][]string{{flagsHashDown, flagsHashHealthy, flagsHashError}}, sortedRequests(rig.requests), "the report sends no request of its own")
	})

	rig.sm.applySeenTrackers(t.Context(), 1, takeSeen(t, seen)...)
	require.Equal(t, TrackerHealthUnregistered, rig.health(t)[flagsHashError], "the automation read sets the label before the next pass")
}

func TestAutomationReadFromTheCacheReportsNothing(t *testing.T) {
	t.Parallel()

	rig := newFlagsRig(t)
	client, err := rig.sm.clientPool.GetClient(t.Context(), 1)
	require.NoError(t, err)
	torrents := snapshotTorrents(client.SyncOwner().Snapshot())
	_, err = rig.sm.TrackerDetails(t.Context(), 1, torrents)
	require.NoError(t, err)

	seen := rig.seenQueue()
	_, err = rig.sm.TrackerDetails(t.Context(), 1, torrents)
	require.NoError(t, err)
	require.Empty(t, seen, "a read that qBittorrent did not answer has nothing new to report")
}

func TestTrackerIconsAreQueuedOnlyForATrackerHost(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		url   string
		host  string
		queue bool
	}{
		{name: "a tracker URL", url: "https://Tracker.example.invalid/announce", host: "tracker.example.invalid", queue: true},
		{name: "no URL", url: "", host: "", queue: false},
		{name: "a pseudo tracker", url: "** [DHT] **", host: "", queue: false},
		{name: "a URL with no host", url: "/announce", host: "Unknown", queue: false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			host, queue := trackerIconHost(tc.url)
			require.Equal(t, tc.queue, queue)
			require.Equal(t, tc.host, host)
		})
	}
}
