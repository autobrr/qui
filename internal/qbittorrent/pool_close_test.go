// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"net/http"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent/syncowner"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

type closeRig struct {
	pool    *ClientPool
	sm      *SyncManager
	client  *Client
	removed *Client
	syncs   atomic.Int32
	started chan struct{}
	release chan struct{}
}

func (r *closeRig) api() *qbt.Client {
	return newInProcessQbtClient(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		switch req.URL.Path {
		case "/api/v2/sync/maindata":
			r.syncs.Add(1)
			select {
			case r.started <- struct{}{}:
			default:
			}
			<-r.release
			_, _ = w.Write([]byte(`{"rid":1,"full_update":true,"torrents":{}}`))
		case "/api/v2/app/webapiVersion":
			_, _ = w.Write([]byte("2.16.0"))
		default:
			http.NotFound(w, req)
		}
	}))
}

func newCloseRig(t *testing.T) *closeRig {
	t.Helper()
	r := &closeRig{}
	api := r.api()
	pool, err := NewClientPool(nil, nil, time.Minute)
	require.NoError(t, err)
	r.pool, r.sm = pool, NewSyncManager(pool, nil)
	r.client = &Client{api: api, syncManager: syncowner.New(api, qbt.DefaultSyncOptions())}
	r.removed = &Client{api: api, syncManager: syncowner.New(api, qbt.DefaultSyncOptions())}
	pool.mu.Lock()
	pool.clients[1] = r.client
	pool.mu.Unlock()
	return r
}

func (r *closeRig) holdSyncs(hold bool) {
	r.started, r.release = make(chan struct{}, 1), make(chan struct{})
	if !hold {
		close(r.release)
	}
}

func TestClosingThePoolCancelsTheSyncsThatWait(t *testing.T) {
	r := newCloseRig(t)
	synctest.Test(t, func(t *testing.T) {
		r.holdSyncs(false)
		r.sm.syncAfterModification(1, r.client, "write")
		r.client.SyncOwner().SyncAfterAdd()

		require.NoError(t, r.pool.Close())
		r.sm.syncAfterModification(1, r.client, "a write after the close")
		time.Sleep(time.Minute)
		synctest.Wait()

		require.Zero(t, r.syncs.Load(), "a sync ran after the pool closed")
	})
}

func TestRemovingAClientDuringItsFirstPoll(t *testing.T) {
	server := qbtstub.New(t, t.TempDir())
	pool := setupTestPool(t)
	defer pool.Close()
	pool.clientTimeout = time.Second
	sm := NewSyncManager(pool, nil)
	ctx := t.Context()
	instance, err := pool.instanceStore.Create(ctx, "source", server.URL, "", "", nil, nil, false, nil)
	require.NoError(t, err)
	server.OnSync = func() { pool.RemoveClient(instance.ID) }

	client, err := pool.GetClient(ctx, instance.ID)
	require.NoError(t, err)
	require.NotNil(t, client.SyncOwner().SnapshotUnchecked(), "the caller lost its first read when the client was removed")
	_, err = pool.GetClientOffline(ctx, instance.ID)
	require.ErrorIs(t, err, ErrClientNotFound)
	sm.trackerHealthMu.RLock()
	_, refreshing := sm.trackerHealthCancel[instance.ID]
	sm.trackerHealthMu.RUnlock()
	require.False(t, refreshing, "started a health loop for a removed client")
}

func TestRemovingAClientDuringASync(t *testing.T) {
	r := &closeRig{}
	api := r.api()
	owner := syncowner.New(api, qbt.DefaultSyncOptions())
	synctest.Test(t, func(t *testing.T) {
		pool, err := NewClientPool(nil, nil, time.Minute)
		require.NoError(t, err)
		pool.mu.Lock()
		pool.clients[1] = &Client{api: api, syncManager: owner}
		pool.mu.Unlock()
		r.holdSyncs(true)
		running := make(chan error, 1)
		go func() { running <- owner.Sync(t.Context()) }()
		<-r.started
		owner.SyncAfterAdd()
		queued := make(chan error, 1)
		go func() { queued <- owner.SyncNext(t.Context()) }()
		synctest.Wait()

		removed := make(chan struct{})
		go func() {
			pool.RemoveClient(1)
			close(removed)
		}()
		synctest.Wait()
		select {
		case <-removed:
		default:
			close(r.release)
			<-removed
			require.NoError(t, pool.Close())
			t.Fatal("removal waited for the sync that triggered it")
		}
		require.ErrorIs(t, owner.Sync(t.Context()), context.Canceled)
		require.ErrorIs(t, <-queued, context.Canceled)

		closed := make(chan error, 1)
		go func() { closed <- pool.Close() }()
		synctest.Wait()
		select {
		case err := <-closed:
			close(r.release)
			t.Fatalf("the pool closed before the removed client's sync finished, returning %v", err)
		default:
		}
		close(r.release)
		require.NoError(t, <-running)
		require.NoError(t, <-closed)
		require.EqualValues(t, 1, r.syncs.Load())
	})
}

func TestClosingThePoolWaitsForARunningSync(t *testing.T) {
	for name, start := range map[string]func(r *closeRig){
		"a background refresh of a stale snapshot": func(r *closeRig) {
			r.client.SyncOwner().RefreshStale()
		},
		"a sync of a client in the pool": func(r *closeRig) {
			go func() { _ = r.client.SyncOwner().Sync(context.Background()) }()
		},
		"a post-write sync of a client that the pool let go": func(r *closeRig) {
			r.sm.syncAfterModification(2, r.removed, "write")
		},
	} {
		t.Run(name, func(t *testing.T) {
			r := newCloseRig(t)
			synctest.Test(t, func(t *testing.T) {
				r.holdSyncs(true)
				start(r)
				<-r.started
				closed := make(chan struct{})
				go func() {
					_ = r.pool.Close()
					close(closed)
				}()

				synctest.Wait()
				select {
				case <-closed:
					t.Fatal("the pool closed while a sync still ran")
				default:
				}

				close(r.release)
				<-closed
			})
		})
	}
}

func TestRemovalWaitsForListenersAlreadyHandlingAnUpdate(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		client := &Client{instanceID: 1}
		pool := &ClientPool{clients: map[int]*Client{1: client}, creationLocks: make(map[int]instanceLock)}
		first := &recordingSyncEventSink{updates: make(chan struct{})}
		second := &recordingSyncEventSink{}
		pool.AddSyncEventSink(first)
		pool.AddSyncEventSink(second)

		go client.dispatchSyncUpdate(qbt.SyncUpdate{})
		synctest.Wait()
		var removed atomic.Bool
		go func() {
			pool.RemoveClient(1)
			removed.Store(true)
		}()
		synctest.Wait()
		early := removed.Load()
		<-first.updates
		synctest.Wait()

		require.False(t, early, "a replacement can start while the second listener still has the old update pending")
		require.True(t, removed.Load())
		client.dispatchSyncError(context.DeadlineExceeded)
		require.Equal(t, []string{"update:1"}, second.events)
	})
}
