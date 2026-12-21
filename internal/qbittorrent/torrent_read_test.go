// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/Masterminds/semver/v3"
	"github.com/autobrr/go-cache/ttlcache"
	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent/syncowner"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/pkg/infohash"
)

func newTorrentReadRig(responses ...string) (*SyncManager, *syncowner.Owner, *atomic.Int32) {
	var updates atomic.Int32
	api := newInProcessQbtClient(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v2/sync/maindata" {
			http.NotFound(w, r)
			return
		}
		n := updates.Add(1)
		if int(n) > len(responses) {
			http.Error(w, "unexpected sync", http.StatusBadRequest)
			return
		}
		_, _ = io.WriteString(w, responses[n-1])
	}))
	client := &Client{api: api, instanceID: 1, syncManager: syncowner.New(api, qbt.DefaultSyncOptions())}
	client.updateHealthStatus(true)
	sm := NewSyncManager(&ClientPool{clients: map[int]*Client{1: client}}, nil)
	return sm, client.SyncOwner(), &updates
}

func TestTorrentRefsRefreshesOnlyPastTheMaximumAge(t *testing.T) {
	t.Parallel()
	sm, owner, updates := newTorrentReadRig(
		fmt.Sprintf(`{"rid":1,"full_update":true,"torrents":{%q:{"name":"Sky 1","added_on":1}}}`, refHashOld),
		fmt.Sprintf(`{"rid":2,"torrents":{%q:{"name":"Sky 2"}}}`, refHashOld),
		fmt.Sprintf(`{"rid":3,"torrents":{%q:{"name":"Sky 3"}}}`, refHashOld),
	)
	synctest.Test(t, func(t *testing.T) {
		require.NoError(t, owner.Sync(t.Context()))
		for _, step := range []struct {
			advance  time.Duration
			read     TorrentRead
			want     string
			requests int32
		}{
			{0, TorrentRead{}, "Sky 1", 1},
			{time.Second, TorrentRead{Freshness: TorrentsByAge(2 * time.Second)}, "Sky 1", 1},
			{time.Second, TorrentRead{Freshness: TorrentsByAge(2 * time.Second)}, "Sky 1", 1},
			{time.Nanosecond, TorrentRead{Freshness: TorrentsByAge(2 * time.Second)}, "Sky 2", 2},
			{0, TorrentRead{Freshness: TorrentsByAge(0)}, "Sky 3", 3},
		} {
			time.Sleep(step.advance)
			refs, err := sm.TorrentRefs(t.Context(), 1, step.read)
			require.NoError(t, err)
			require.Len(t, refs, 1)
			require.Equal(t, step.want, refs[0].Name)
			synctest.Wait()
			require.Equal(t, step.requests, updates.Load())
		}
	})
}

func TestTorrentReadsRetryAfterASyncLeavesOutATorrent(t *testing.T) {
	t.Parallel()
	initial := fmt.Sprintf(`{"rid":1,"full_update":true,"torrents":{%q:{"name":"Sky","added_on":1}}}`, refHashOld)
	partial := fmt.Sprintf(`{"rid":2,"torrents":{%q:{"progress":1}}}`, refHashNew)
	full := fmt.Sprintf(`{"rid":3,"full_update":true,"torrents":{%q:{"name":"Sky","added_on":1},%q:{"name":"River","added_on":2}},"trackers":{"https://river.example.invalid":[%[2]q]}}`, refHashOld, refHashNew)

	t.Run("by age", func(t *testing.T) {
		t.Parallel()
		sm, owner, updates := newTorrentReadRig(initial, partial, full)
		synctest.Test(t, func(t *testing.T) {
			require.NoError(t, owner.Sync(t.Context()))
			client := sm.clientPool.clients[1]
			client.setVersion(semver.MustParse("2.15.1"))
			client.optimisticUpdates = ttlcache.New[string, *OptimisticTorrentUpdate]()
			defer client.optimisticUpdates.Close()
			time.Sleep(2*time.Second + time.Nanosecond)
			refs, trackers, err := sm.TorrentRefsWithTrackers(t.Context(), 1, true)
			require.NoError(t, err)
			require.ElementsMatch(t, []string{refHashOld, refHashNew}, refHashes(refs))
			require.Equal(t, []qbt.TorrentTracker{{Url: "https://river.example.invalid"}}, trackers.Trackers(refHashNew))
			require.Equal(t, int32(3), updates.Load())
		})
	})

	t.Run("verified selection", func(t *testing.T) {
		t.Parallel()
		sm, owner, updates := newTorrentReadRig(initial, partial, full)
		synctest.Test(t, func(t *testing.T) {
			require.NoError(t, owner.Sync(t.Context()))
			view := TorrentListView{InstanceID: 1, RequireFresh: true, WithHelperTorrents: true}
			time.Sleep(2 * time.Second)
			response, err := sm.ListTorrents(t.Context(), view)
			require.NoError(t, err)
			require.Equal(t, 1, response.Total)
			require.Equal(t, int32(1), updates.Load())

			time.Sleep(time.Nanosecond)
			response, err = sm.ListTorrents(t.Context(), view)
			require.NoError(t, err)
			require.Equal(t, 2, response.Total)
			require.Len(t, response.Torrents, 2)
			require.Equal(t, int32(3), updates.Load())
		})
	})

	t.Run("the full update request gets another partial response", func(t *testing.T) {
		t.Parallel()
		sm, owner, updates := newTorrentReadRig(initial, partial, partial)
		require.NoError(t, owner.Sync(t.Context()))
		refs, err := sm.TorrentRefs(t.Context(), 1, TorrentRead{Freshness: TorrentsByAge(0)})
		require.ErrorContains(t, err, "refresh maindata after an update that left out new torrents:")
		require.Nil(t, refs)
		require.Equal(t, int32(3), updates.Load())
	})
}

func TestVerifiedSelectionRejectsAnExpiredRefresh(t *testing.T) {
	t.Parallel()
	sm, _, updates := newTorrentReadRig(fmt.Sprintf(`{"rid":1,"full_update":true,"torrents":{%q:{"name":"Sky","added_on":1}}}`, refHashOld))
	client := sm.clientPool.clients[1]
	opts := qbt.DefaultSyncOptions()
	var hold <-chan time.Time
	opts.OnSyncUpdate = func(qbt.SyncUpdate) { <-hold }
	client.syncManager = syncowner.New(client.api, opts)
	synctest.Test(t, func(t *testing.T) {
		hold = time.After(2*time.Second + time.Nanosecond)
		response, err := sm.ListTorrents(t.Context(), TorrentListView{InstanceID: 1, RequireFresh: true})
		require.Error(t, err)
		require.Nil(t, response)
		require.Equal(t, int32(1), updates.Load())
	})
}

func TestCachedTorrentRefsKeepASnapshotThatLeftOutATorrent(t *testing.T) {
	t.Parallel()
	sm, owner, updates := newTorrentReadRig(
		fmt.Sprintf(`{"rid":1,"full_update":true,"torrents":{%q:{"name":"Sky","added_on":1}}}`, refHashOld),
		fmt.Sprintf(`{"rid":2,"torrents":{%q:{"progress":1}}}`, refHashNew),
		fmt.Sprintf(`{"rid":3,"full_update":true,"torrents":{%q:{"name":"Sky","added_on":1},%q:{"name":"River","added_on":2}}}`, refHashOld, refHashNew),
	)
	synctest.Test(t, func(t *testing.T) {
		require.NoError(t, owner.Sync(t.Context()))
		require.NoError(t, owner.Sync(t.Context()))
		require.True(t, owner.LeftOutTorrents(owner.SnapshotUnchecked()))
		for _, freshness := range []TorrentFreshness{TorrentsCached(), TorrentsRidingSyncs(), TorrentsByAge(2 * time.Second)} {
			refs, err := sm.TorrentRefs(t.Context(), 1, TorrentRead{Freshness: freshness})
			require.NoError(t, err)
			require.Equal(t, []string{refHashOld}, refHashes(refs))
			synctest.Wait()
			require.Equal(t, int32(2), updates.Load())
		}

		response, err := sm.ListTorrents(t.Context(), TorrentListView{InstanceID: 1, RequireFresh: true})
		require.NoError(t, err)
		require.Equal(t, 2, response.Total)
		require.Equal(t, int32(3), updates.Load())
	})
}

func TestTorrentRefsApplyPendingStatesOnlyWhenRequested(t *testing.T) {
	t.Parallel()
	sm, _ := newPendingStateRig(t)
	require.NoError(t, sm.BulkAction(t.Context(), 1, []string{pendingHashPaused}, "pause"))
	for _, tc := range []struct {
		pending bool
		want    qbt.TorrentState
	}{
		{true, qbt.TorrentStatePausedUp},
		{false, qbt.TorrentStateStalledUp},
	} {
		refs, err := sm.TorrentRefs(t.Context(), 1, TorrentRead{Hashes: infohash.ParseAll([]string{pendingHashPaused}), PendingStates: tc.pending})
		require.NoError(t, err)
		require.Len(t, refs, 1)
		require.Equal(t, tc.want, refs[0].State)
	}
}

func TestTorrentRefsKeepPendingPausesOnReadsWithoutTheTwoSecondLimit(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name      string
		freshness TorrentFreshness
		keepPause bool
	}{
		{"cached", TorrentsCached(), true},
		{"riding", TorrentsRidingSyncs(), true},
		{"over two seconds", TorrentsByAge(2*time.Second + time.Nanosecond), true},
		{"two seconds", TorrentsByAge(2 * time.Second), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			client, stub, sm, _ := newSyncedStubClient(t, "2.15.1")
			ctx := t.Context()
			require.NoError(t, client.SyncOwner().Sync(ctx))
			stub.Add(qbtstub.Torrent{Hash: refHashNew, Name: "River"})
			client.optimisticUpdates.Set(refHashNew, &OptimisticTorrentUpdate{
				State: qbt.TorrentStatePausedUp, UpdatedAt: time.Now(), Action: "pause",
			}, 30*time.Second)

			refs, err := sm.TorrentRefs(ctx, 1, TorrentRead{Freshness: tc.freshness, PendingStates: true})
			require.NoError(t, err)
			require.Equal(t, []string{hashA}, refHashes(refs))
			require.Equal(t, 1, stub.Syncs())

			require.NoError(t, client.SyncOwner().Sync(ctx))
			refs, err = sm.GetAllTorrentRefs(ctx, 1)
			require.NoError(t, err)
			i := slices.IndexFunc(refs, func(ref *qbt.Torrent) bool { return ref.Hash == refHashNew })
			require.GreaterOrEqual(t, i, 0)
			require.Equal(t, tc.keepPause, refs[i].State == qbt.TorrentStatePausedUp)
		})
	}
}

func TestTorrentRefsByHashKeepsEachPositionAndFirstTorrentCopies(t *testing.T) {
	t.Parallel()
	sm, owner, updates := newTorrentReadRig(
		fmt.Sprintf(`{"rid":1,"full_update":true,"torrents":{%q:{"name":"Sky","added_on":1},%q:{"name":"River","added_on":2,"infohash_v2":%q}}}`, refHashOld, refHashNew, filesHashV2),
	)
	require.NoError(t, owner.Sync(t.Context()))
	hashes := infohash.ParseAll([]string{refRigMissing, "  " + strings.ToUpper(refHashOld) + " ", filesHashV2, refHashOld})
	found, err := sm.TorrentRefsByHash(t.Context(), 1, hashes, TorrentsCached())
	require.NoError(t, err)
	require.Len(t, found, 4)
	require.Nil(t, found[0])
	require.NotNil(t, found[1])
	require.Equal(t, refHashOld, found[1].Hash)
	require.NotNil(t, found[2])
	require.Equal(t, refHashNew, found[2].Hash)
	require.Same(t, found[1], found[3])
	first, ok := FirstTorrent(found)
	require.True(t, ok)
	require.Equal(t, refHashOld, first.Hash)
	first.Name = "Changed"
	original, ok := NewHashIndex(owner.SnapshotUnchecked()).Torrent(hashes[1])
	require.True(t, ok)
	require.Same(t, original, found[1])
	require.Equal(t, "Sky", original.Name)
	missing, ok := FirstTorrent(found[:1])
	require.False(t, ok)
	require.Nil(t, missing)
	require.Equal(t, int32(1), updates.Load())
}

func TestFreshTorrentRowsWaitForTheNextSync(t *testing.T) {
	t.Parallel()
	testFreshReadSeesTorrentAddedDuringInFlightSync(t, func(ctx context.Context, sm *SyncManager) ([]string, error) {
		sm.instanceName = func(context.Context, int) (string, error) { return "seedbox", nil }
		rows, err := sm.TorrentRows(ctx, 1, TorrentsFresh())
		return viewHashes(rows), err
	})
}

func TestTorrentRowsWhenASyncFinishesDuringTheInstanceNameLookup(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name      string
		freshness TorrentFreshness
		want      string
	}{
		{"riding keeps the earlier snapshot", TorrentsRidingSyncs(), "Sky"},
		{"cached sees the later snapshot", TorrentsCached(), "River"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			sm, owner, updates := newTorrentReadRig(
				fmt.Sprintf(`{"rid":1,"full_update":true,"torrents":{%q:{"name":"Sky","added_on":1}}}`, refHashOld),
				fmt.Sprintf(`{"rid":2,"torrents":{%q:{"name":"River"}}}`, refHashOld),
			)
			sm.instanceName = func(ctx context.Context, _ int) (string, error) {
				return "seedbox", owner.Sync(ctx)
			}
			require.NoError(t, owner.Sync(t.Context()))
			rows, err := sm.TorrentRows(t.Context(), 1, tc.freshness)
			require.NoError(t, err)
			require.Len(t, rows, 1)
			require.Equal(t, tc.want, rows[0].Name)
			require.Equal(t, int32(2), updates.Load())
		})
	}
}

func TestCachedTorrentRowsStopWhenTheReadIsCancelledDuringTheInstanceNameLookup(t *testing.T) {
	t.Parallel()
	sm, _ := newRefRig(t)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	sm.instanceName = func(context.Context, int) (string, error) {
		cancel()
		return "seedbox", nil
	}
	rows, err := sm.TorrentRows(ctx, 1, TorrentsCached())
	require.ErrorIs(t, err, context.Canceled)
	require.Empty(t, rows)
}
