// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/synctest"
	"time"

	"github.com/stretchr/testify/require"
)

type awaitedClient struct {
	client *Client
	err    error
}

func awaitClientBehindAHealthCheck(ctx context.Context, t *testing.T) (*ClientPool, *Client, instanceLock, <-chan awaitedClient) {
	t.Helper()
	const instanceID = 1
	client := &Client{instanceID: instanceID}
	pool := &ClientPool{clients: map[int]*Client{instanceID: client}, creationLocks: map[int]instanceLock{}}
	inFlight := pool.getInstanceLock(instanceID)
	inFlight.Lock()
	got := make(chan awaitedClient, 1)
	go func() {
		client, err := pool.AwaitClientWithTimeout(ctx, instanceID, time.Minute)
		got <- awaitedClient{client, err}
	}()
	synctest.Wait()
	select {
	case answer := <-got:
		t.Fatalf("answered while another health check runs: %+v", answer)
	default:
	}
	return pool, client, inFlight, got
}

func TestClientPool_AwaitClient_UsesTheResultOfTheHealthCheckInFlight(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		_, client, inFlight, got := awaitClientBehindAHealthCheck(t.Context(), t)

		client.updateHealthStatus(true)
		inFlight.Unlock()

		answer := <-got
		require.NoError(t, answer.err)
		require.Same(t, client, answer.client)
	})
}

func TestClientPool_AwaitClient_StopsWaitingWhenTheCallerStops(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		stopped := errors.New("request ended")
		ctx, cancel := context.WithCancelCause(t.Context())
		pool, _, inFlight, got := awaitClientBehindAHealthCheck(ctx, t)

		cancel(stopped)

		answer := <-got
		require.ErrorIs(t, answer.err, stopped)
		require.Nil(t, answer.client)
		require.False(t, pool.getInstanceLock(1).TryLock(), "the health check in flight keeps its lock")
		inFlight.Unlock()
	})
}

func TestSyncManager_AwaitDirectoryContent_WaitsForTheHealthCheckInFlight(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		const instanceID = 1
		pool := &ClientPool{clients: map[int]*Client{instanceID: {instanceID: instanceID}}, creationLocks: map[int]instanceLock{}}
		inFlight := pool.getInstanceLock(instanceID)
		inFlight.Lock()
		defer inFlight.Unlock()
		stopped := errors.New("request ended")
		ctx, cancel := context.WithCancelCause(t.Context())
		listed := make(chan error, 1)
		go func() {
			_, err := (&SyncManager{clientPool: pool}).AwaitDirectoryContent(ctx, instanceID, "/seeds", "dirs")
			listed <- err
		}()

		synctest.Wait()
		select {
		case err := <-listed:
			t.Fatalf("answered while another health check runs: %v", err)
		default:
		}
		cancel(stopped)

		err := <-listed
		require.ErrorIs(t, err, ErrNoClient)
		require.ErrorIs(t, err, stopped)
	})
}

func TestSyncManager_AwaitDirectoryContent_ConnectsAnInstanceThatHasNoClientYet(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			_, _ = w.Write([]byte("Ok."))
		case "/api/v2/app/webapiVersion":
			_, _ = w.Write([]byte("2.11.2"))
		case "/api/v2/app/getDirectoryContent":
			_, _ = w.Write([]byte(`["/seeds/Show.S01"]`))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	pool := setupTestPool(t)
	t.Cleanup(func() { _ = pool.Close() })
	inst, err := pool.instanceStore.Create(t.Context(), "seeds", srv.URL, "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)

	content, err := (&SyncManager{clientPool: pool}).AwaitDirectoryContent(t.Context(), inst.ID, "/seeds", "dirs")

	require.NoError(t, err)
	require.Equal(t, []string{"/seeds/Show.S01"}, content)
}
