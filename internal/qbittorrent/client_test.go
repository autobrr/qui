// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/Masterminds/semver/v3"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/avast/retry-go"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent/syncowner"
	"github.com/autobrr/qui/internal/testutil/syncsnap"
	"github.com/autobrr/qui/pkg/infohash"
)

type peerSyncTestTransport func(*http.Request) (*http.Response, error)

func (f peerSyncTestTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func serveInProcess(c *qbt.Client, handler http.Handler) *qbt.Client {
	transport := peerSyncTestTransport(func(req *http.Request) (*http.Response, error) {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if err := req.Context().Err(); err != nil {
			return nil, err
		}
		return rec.Result(), nil
	})
	return c.WithHTTPClient(&http.Client{Transport: transport})
}

func newInProcessQbtClient(handler http.Handler) *qbt.Client {
	return serveInProcess(qbt.NewClient(qbt.Config{Host: "http://qbt.example.invalid"}), handler)
}

func TestPeerSyncManagerIdleExpiry(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		const activeHash = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
		const idleHash = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
		qbtClient := qbt.NewClient(qbt.Config{Host: "http://example.invalid"}).WithHTTPClient(&http.Client{
			Transport: peerSyncTestTransport(func(r *http.Request) (*http.Response, error) {
				require.Equal(t, "/api/v2/sync/torrentPeers", r.URL.Path)
				body := `{"rid":1,"full_update":true,"peers":{"192.0.2.1:1":{"ip":"192.0.2.1","dl_speed":10}}}`
				if r.URL.Query().Get("rid") == "1" {
					body = `{"rid":2,"peers":{"192.0.2.1:1":{"dl_speed":20}}}`
				} else {
					require.Equal(t, "0", r.URL.Query().Get("rid"))
				}
				return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
			}),
		})
		client := &Client{api: qbtClient, peerSyncManager: make(map[infohash.Hash]*peerSyncEntry)}
		active := client.GetOrCreatePeerSyncManager(testHash(activeHash))
		idle := client.GetOrCreatePeerSyncManager(testHash(idleHash))
		require.NoError(t, active.Sync(t.Context()))
		require.NoError(t, idle.Sync(t.Context()))

		time.Sleep(4 * time.Minute)
		require.Same(t, active, client.GetOrCreatePeerSyncManager(testHash(strings.ToUpper(activeHash))))
		require.NoError(t, active.Sync(t.Context()))
		require.Equal(t, int64(2), active.GetPeers().Rid)
		require.Equal(t, "192.0.2.1", active.GetPeers().Peers["192.0.2.1:1"].IP)
		require.EqualValues(t, 20, active.GetPeers().Peers["192.0.2.1:1"].DownSpeed)

		time.Sleep(2 * time.Minute)
		synctest.Wait()
		require.NotContains(t, client.peerSyncManager, testHash(idleHash), "idle entries expire without another lookup")
		require.Contains(t, client.peerSyncManager, testHash(activeHash), "reads renew the idle timeout")
		require.Equal(t, int64(1), idle.GetPeers().Rid, "eviction preserves data held by an existing reader")
		replacement := client.GetOrCreatePeerSyncManager(testHash(idleHash))
		require.NotSame(t, idle, replacement)
		require.NoError(t, replacement.Sync(t.Context()))
		require.Equal(t, int64(1), replacement.GetPeers().Rid, "a reopened torrent starts with a full sync")

		time.Sleep(6 * time.Minute)
		synctest.Wait()
		require.Empty(t, client.peerSyncManager)
	})
}

func TestPeerSyncManagerTorrentRemoval(t *testing.T) {
	const activeHash = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	const removedHash = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	var phase atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/webapiVersion":
			_, _ = io.WriteString(w, "2.16.0")
		case "/api/v2/sync/maindata":
			switch phase.Load() {
			case 0:
				_, _ = fmt.Fprintf(w, `{"rid":1,"full_update":true,"torrents":{%q:{},%q:{}}}`, activeHash, removedHash)
			case 1:
				_, _ = fmt.Fprintf(w, `{"rid":2,"torrents_removed":[%q]}`, removedHash)
			default:
				_, _ = io.WriteString(w, `{"rid":3,"full_update":true,"torrents":{}}`)
			}
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	client, err := NewClientWithTimeout(1, srv.URL, "", "", "", nil, nil, false, time.Second, time.Second)
	require.NoError(t, err)
	defer client.optimisticUpdates.Close()
	require.NoError(t, client.SyncOwner().Sync(t.Context()))
	active := client.GetOrCreatePeerSyncManager(testHash(activeHash))
	removed := client.GetOrCreatePeerSyncManager(testHash(strings.ToUpper(removedHash)))
	empty := syncsnap.Update(t).Snapshot
	t.Cleanup(func() { client.prunePeerSyncManagers(empty) })

	phase.Store(1)
	require.NoError(t, client.SyncOwner().Sync(t.Context()))
	require.NotContains(t, client.peerSyncManager, testHash(removedHash))
	require.Same(t, active, client.GetOrCreatePeerSyncManager(testHash(activeHash)), "an unchanged torrent survives a delta")
	require.NotSame(t, removed, client.GetOrCreatePeerSyncManager(testHash(removedHash)))

	phase.Store(2)
	require.NoError(t, client.SyncOwner().Sync(t.Context()))
	require.Empty(t, client.peerSyncManager, "a full refresh removes absent torrents")
}

type mockSyncEventSink struct {
	mu                   sync.Mutex
	trackerHealthUpdates []int
	syncErrors           []*syncErrorCall
}

type syncErrorCall struct {
	instanceID int
	err        error
}

func (*mockSyncEventSink) HandleSyncUpdate(int, qbt.SyncUpdate) {}

func (m *mockSyncEventSink) HandleSyncError(instanceID int, err error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.syncErrors = append(m.syncErrors, &syncErrorCall{instanceID: instanceID, err: err})
}

func (m *mockSyncEventSink) HandleTrackerHealthUpdated(instanceID int) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.trackerHealthUpdates = append(m.trackerHealthUpdates, instanceID)
}

func (m *mockSyncEventSink) getSyncErrorCalls() []*syncErrorCall {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.syncErrors
}

func (m *mockSyncEventSink) getTrackerHealthUpdates() []int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]int(nil), m.trackerHealthUpdates...)
}

func TestGetTorrentPeersSyncsAndMergesWithoutProxyWarmup(t *testing.T) {
	const peersHash = "abc123abc123abc123abc123abc123abc123abc1"
	var requests atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v2/sync/torrentPeers" || r.URL.Query().Get("hash") != peersHash {
			t.Errorf("unexpected request: %s", r.URL)
			http.NotFound(w, r)
			return
		}
		requests.Add(1)
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Query().Get("rid") {
		case "0":
			_, _ = w.Write([]byte(`{"rid":1,"full_update":true,"peers":{"keep":{"client":"test","dl_speed":10},"remove":{"client":"test"}}}`))
		case "1":
			_, _ = w.Write([]byte(`{"rid":2,"full_update":false,"peers":{"keep":{"dl_speed":20},"add":{"client":"new"}},"peers_removed":["remove"]}`))
		default:
			t.Errorf("unexpected rid: %s", r.URL.Query().Get("rid"))
			http.Error(w, "unexpected rid", http.StatusBadRequest)
		}
	}))
	defer srv.Close()

	client := &Client{
		api:             qbt.NewClient(qbt.Config{Host: srv.URL, APIKey: "test-key"}),
		isHealthy:       true,
		peerSyncManager: make(map[infohash.Hash]*peerSyncEntry),
	}
	sm := &SyncManager{clientPool: &ClientPool{clients: map[int]*Client{1: client}}}

	full, err := sm.GetTorrentPeers(t.Context(), 1, peersHash)
	require.NoError(t, err)
	require.Equal(t, int64(1), full.Rid)
	require.Len(t, full.Peers, 2)
	require.Contains(t, full.Peers, "remove")

	merged, err := sm.GetTorrentPeers(t.Context(), 1, peersHash)
	require.NoError(t, err)
	require.Equal(t, int64(2), merged.Rid)
	require.Len(t, merged.Peers, 2)
	require.NotContains(t, merged.Peers, "remove")
	require.Equal(t, "new", merged.Peers["add"].Client)
	require.Equal(t, "test", merged.Peers["keep"].Client)
	require.Equal(t, int64(20), merged.Peers["keep"].DownSpeed)
	require.Equal(t, int64(2), requests.Load())
}

func TestClientUpdateServerStateDoesNotBlockOnClientMutex(t *testing.T) {
	t.Parallel()

	client := &Client{}
	client.mu.RLock()
	defer client.mu.RUnlock()

	done := make(chan struct{})
	go func() {
		defer close(done)
		client.updateServerState(qbt.ServerState{ConnectionStatus: "connected"})
	}()

	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("updateServerState blocked waiting for Client.mu write lock")
	}
}

func TestClientCheckedGetterDoesNotConvoyCapabilityReaders(t *testing.T) {
	syncStarted := make(chan struct{})
	releaseSync := make(chan struct{})
	var closeSyncStarted sync.Once
	var releaseSyncOnce sync.Once
	release := func() {
		releaseSyncOnce.Do(func() { close(releaseSync) })
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/sync/maindata":
			closeSyncStarted.Do(func() { close(syncStarted) })
			<-releaseSync
			_, _ = w.Write([]byte(`{"rid":1,"full_update":true,"torrents":{}}`))
		case "/api/v2/app/webapiVersion":
			_, _ = w.Write([]byte("2.16.0"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	defer release()

	qbtClient := qbt.NewClient(qbt.Config{Host: srv.URL, Timeout: 60})
	syncOpts := qbt.DefaultSyncOptions()
	syncOpts.DynamicSync = true
	client := &Client{
		api:         qbtClient,
		syncManager: syncowner.New(qbtClient, syncOpts),
		version:     semver.MustParse("2.16.0"),
	}

	getterDone := make(chan struct{})
	go func() {
		defer close(getterDone)
		_ = client.getTorrentsByHashes(infohash.ParseAll([]string{"abc"}))
	}()

	select {
	case <-syncStarted:
	case <-time.After(time.Second):
		t.Fatal("checked getter did not start a sync")
	}

	refreshDone := make(chan error, 1)
	go func() {
		refreshDone <- client.RefreshCapabilities(context.Background())
	}()

	writerQueued := make(chan struct{})
	stopWriterProbe := make(chan struct{})
	var stopWriterProbeOnce sync.Once
	stopProbe := func() {
		stopWriterProbeOnce.Do(func() { close(stopWriterProbe) })
	}
	defer stopProbe()
	go func() {
		for {
			select {
			case <-stopWriterProbe:
				return
			default:
			}

			probeDone := make(chan struct{})
			go func() {
				client.mu.RLock()
				_ = client.version
				client.mu.RUnlock()
				close(probeDone)
			}()

			select {
			case <-probeDone:
			case <-stopWriterProbe:
				return
			case <-time.After(10 * time.Millisecond):
				close(writerQueued)
				return
			}
		}
	}()

	refreshComplete := false
	select {
	case err := <-refreshDone:
		require.NoError(t, err)
		refreshComplete = true
	case <-writerQueued:
	case <-time.After(time.Second):
		t.Fatal("capability refresh neither completed nor queued for the client lock")
	}
	stopProbe()

	readDone := make(chan bool, 1)
	go func() {
		readDone <- client.Supports(CapSetTags)
	}()

	select {
	case supported := <-readDone:
		require.True(t, supported)
	case <-time.After(time.Second):
		t.Fatal("capability reader convoyed behind checked getter and pending writer")
	}

	release()

	if !refreshComplete {
		select {
		case err := <-refreshDone:
			require.NoError(t, err)
		case <-time.After(time.Second):
			t.Fatal("capability refresh did not finish")
		}
	}

	select {
	case <-getterDone:
	case <-time.After(time.Second):
		t.Fatal("checked getter did not finish")
	}
}

func TestNewClientWithTimeoutRejectsLoginCookiesWithoutVerifiedSessionMarker(t *testing.T) {
	t.Parallel()

	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{
				Name:     "SID",
				Value:    "unverified",
				Secure:   true,
				HttpOnly: true,
				SameSite: http.SameSiteStrictMode,
			})
			_, _ = w.Write([]byte("Ok."))
		case "/api/v2/app/webapiVersion":
			_, _ = w.Write([]byte("<html><title>Login</title></html>"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	client, err := NewClientWithTimeout(1, srv.URL, "user", "pass", "", nil, nil, true, time.Second, 60*time.Second)

	require.Error(t, err)
	require.Nil(t, client)
	require.Contains(t, err.Error(), "failed to verify qBittorrent session")
	require.Contains(t, err.Error(), "invalid qBittorrent WebAPI version")
}

func TestNewClientWithTimeoutToleratesSlowCapabilitiesFetch(t *testing.T) {
	t.Parallel()

	ctx, expire := context.WithCancelCause(t.Context())
	defer expire(nil)
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{
				Name:     "SID",
				Value:    "slow-instance",
				Secure:   true,
				HttpOnly: true,
				SameSite: http.SameSiteStrictMode,
			})
			_, _ = w.Write([]byte("Ok."))
		case "/api/v2/app/webapiVersion":
			expire(context.DeadlineExceeded)
			<-r.Context().Done()
			panic(http.ErrAbortHandler)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	client, err := newClient(ctx, 1, srv.URL, "user", "pass", "", nil, nil, true, 60*time.Second)

	require.NoError(t, err, "transient capability fetch failures must not block client creation")
	require.NotNil(t, client)
	require.False(t, client.IsHealthy(), "client should start unhealthy until a capability refresh succeeds")
	require.ErrorIs(t, context.Cause(ctx), context.DeadlineExceeded, "client did not reach the capability lookup")
}

func TestNewClientWithTimeoutTransportIndependentOfLoginBudget(t *testing.T) {
	t.Parallel()

	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{
				Name:     "SID",
				Value:    "quick-login",
				Secure:   true,
				HttpOnly: true,
				SameSite: http.SameSiteStrictMode,
			})
			_, _ = w.Write([]byte("Ok."))
		case "/api/v2/app/webapiVersion":
			_, _ = w.Write([]byte("2.16.0"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	client, err := NewClientWithTimeout(1, srv.URL, "user", "pass", "", nil, nil, true, 3*time.Second, 60*time.Second)

	require.NoError(t, err)
	require.Equal(t, 60*time.Second, client.api.GetHTTPClient().Timeout, "transport timeout must come from the pool, not the creation budget")
}

func TestTruncateWebAPIVersion(t *testing.T) {
	t.Parallel()

	require.Equal(t, "2.11.2", truncateWebAPIVersion("2.11.2"))
	require.Equal(t, "<html> <body> login</body> </html>", truncateWebAPIVersion("<html>\n  <body> login</body>\n</html>"))

	got := truncateWebAPIVersion(strings.Repeat(`<div class="login">`, 100))
	require.LessOrEqual(t, len(got), 67)
	require.True(t, strings.HasSuffix(got, "..."))
}

func TestRefreshCapabilitiesBoundsOversizedBodyInError(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(strings.Repeat("<div>proxy login page</div>", 1024)))
	}))
	defer srv.Close()

	client := &Client{api: qbt.NewClient(qbt.Config{Host: srv.URL, Timeout: 1})}

	err := client.RefreshCapabilities(context.Background())

	require.Error(t, err)
	require.ErrorIs(t, err, errInvalidWebAPIVersion)
	require.Less(t, len(err.Error()), 256, "proxy pages must not flow verbatim into the error chain")
}

func TestClientDispatchSyncErrorNilSinkDoesNotPanic(t *testing.T) {
	t.Parallel()

	client := &Client{
		instanceID:    42,
		syncEventSink: nil,
	}

	testErr := errors.New("connection refused")

	client.dispatchSyncError(testErr)
}

func TestClientDispatchSyncErrorNilErrorDoesNotCallSink(t *testing.T) {
	t.Parallel()

	sink := &mockSyncEventSink{}
	client := &Client{
		instanceID:    42,
		syncEventSink: sink,
	}

	client.dispatchSyncError(nil)

	calls := sink.getSyncErrorCalls()
	if len(calls) != 0 {
		t.Errorf("expected 0 calls to HandleSyncError for nil error, got %d", len(calls))
	}
}

func TestClientHandleSyncManagerErrorIgnoresContextStopped(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		err  error
	}{
		{
			name: "wrapped sentinel",
			err:  fmt.Errorf("could not get main data: %w", context.Canceled),
		},
		{
			name: "retry wrapper text",
			err:  errors.New("could not get main data: error making request: All attempts fail: context canceled"),
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			sink := &mockSyncEventSink{}
			client := &Client{
				instanceID:      42,
				isHealthy:       true,
				syncEventSink:   sink,
				lastServerState: &qbt.ServerState{ConnectionStatus: "connected"},
			}

			client.handleSyncManagerError(tc.err)

			require.True(t, client.IsHealthy())
			require.NotNil(t, client.GetCachedServerState())
			require.Empty(t, sink.getSyncErrorCalls())
		})
	}
}

func TestClientHandleSyncManagerErrorKeepsHealthyForDeadline(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		err  error
	}{
		{
			name: "deadline sentinel",
			err:  fmt.Errorf("could not get main data: %w", context.DeadlineExceeded),
		},
		{
			name: "retry deadline text",
			err:  errors.New("could not get main data: error making request: All attempts fail: context deadline exceeded"),
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			sink := &mockSyncEventSink{}
			client := &Client{
				instanceID:      42,
				isHealthy:       true,
				syncEventSink:   sink,
				lastServerState: &qbt.ServerState{ConnectionStatus: "connected"},
			}

			client.handleSyncManagerError(tc.err)

			require.True(t, client.IsHealthy())
			require.NotNil(t, client.GetCachedServerState())
			require.Len(t, sink.getSyncErrorCalls(), 1)
		})
	}
}

func TestIsDeadlineExpired(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		err  error
		want bool
	}{
		{name: "nil", err: nil, want: false},
		{name: "deadline sentinel", err: fmt.Errorf("could not get main data: %w", context.DeadlineExceeded), want: true},
		{name: "flattened retry text", err: errors.New("All attempts fail: #1: Get \"http://gluetun:8080/api/v2/app/webapiVersion\": context deadline exceeded"), want: true},
		{name: "mixed retry ending in hard failure", err: retry.Error{context.DeadlineExceeded, errors.New("connection refused")}, want: false},
		{name: "mixed retry ending in deadline", err: retry.Error{errors.New("connection refused"), context.DeadlineExceeded}, want: true},
		{name: "net/http client timeout", err: errors.New("Get \"http://x\": net/http: request canceled (Client.Timeout exceeded while awaiting headers)"), want: true},
		{name: "cancellation", err: context.Canceled, want: false},
		{name: "connection refused", err: errors.New("dial tcp 127.0.0.1:1: connect: connection refused"), want: false},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			require.Equal(t, tc.want, IsDeadlineExpired(tc.err))
		})
	}
}

func TestClientHealthCheckKeepsHealthOnDeadline(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		qbtClient := newInProcessQbtClient(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			<-r.Context().Done()
		}))
		client := &Client{api: qbtClient, instanceID: 42, isHealthy: true}

		ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
		defer cancel()

		err := client.HealthCheck(ctx)
		require.Error(t, err)
		require.True(t, client.IsHealthy(), "a timed-out probe must not demote a healthy client")
	})
}

func TestClientHealthCheckMarksUnhealthyOnHardFailure(t *testing.T) {
	t.Parallel()

	client := &Client{api: qbt.NewClient(qbt.Config{Host: "http://127.0.0.1:1", Timeout: 60}), instanceID: 42, isHealthy: true}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	err := client.HealthCheck(ctx)
	require.Error(t, err)
	require.False(t, client.IsHealthy(), "a hard connection failure must demote the client")
}

func TestClientHandleSyncManagerErrorMarksUnhealthyForRealError(t *testing.T) {
	t.Parallel()

	sink := &mockSyncEventSink{}
	client := &Client{
		instanceID:      42,
		isHealthy:       true,
		syncEventSink:   sink,
		lastServerState: &qbt.ServerState{ConnectionStatus: "connected"},
	}

	client.handleSyncManagerError(errors.New("connection refused"))

	require.False(t, client.IsHealthy())
	require.Nil(t, client.GetCachedServerState())
	require.Len(t, sink.getSyncErrorCalls(), 1)
}

func TestSplitHostUserinfo(t *testing.T) {
	tests := []struct {
		name     string
		host     string
		wantHost string
		wantUser string
		wantPass string
	}{
		{
			name:     "plain host unchanged",
			host:     "http://qbit.example.com:8080",
			wantHost: "http://qbit.example.com:8080",
		},
		{
			name:     "userinfo stripped and returned",
			host:     "https://proxyuser:proxypass@qbit.example.com",
			wantHost: "https://qbit.example.com",
			wantUser: "proxyuser",
			wantPass: "proxypass",
		},
		{
			name:     "userinfo without password",
			host:     "http://onlyuser@qbit.example.com:8080/base",
			wantHost: "http://qbit.example.com:8080/base",
			wantUser: "onlyuser",
		},
		{
			name:     "password-only userinfo",
			host:     "https://:proxypass@qbit.example.com",
			wantHost: "https://qbit.example.com",
			wantPass: "proxypass",
		},
		{
			name:     "empty host",
			host:     "",
			wantHost: "",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gotHost, gotUser, gotPass := splitHostUserinfo(tt.host)
			require.Equal(t, tt.wantHost, gotHost)
			require.Equal(t, tt.wantUser, gotUser)
			require.Equal(t, tt.wantPass, gotPass)
		})
	}
}

func TestNewClientWithTimeoutEnablesBulkTrackerFetch(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		version      string
		bulkRequests int
	}{
		{version: "2.11.3", bulkRequests: 0},
		{version: "2.11.4", bulkRequests: 1},
	} {
		t.Run(tc.version, func(t *testing.T) {
			t.Parallel()

			var mu sync.Mutex
			hits := map[string]int{}
			srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				mu.Lock()
				hits[r.URL.Path]++
				mu.Unlock()
				switch r.URL.Path {
				case "/api/v2/auth/login":
					http.SetCookie(w, &http.Cookie{
						Name:     "SID",
						Value:    "bulk-trackers",
						Secure:   true,
						HttpOnly: true,
						SameSite: http.SameSiteStrictMode,
					})
					_, _ = w.Write([]byte("Ok."))
				case "/api/v2/app/webapiVersion":
					_, _ = w.Write([]byte(tc.version))
				case "/api/v2/torrents/info":
					var out []qbt.Torrent
					for hash := range strings.SplitSeq(r.URL.Query().Get("hashes"), "|") {
						out = append(out, qbt.Torrent{Hash: hash, Trackers: []qbt.TorrentTracker{{Url: "https://tracker.example.invalid/announce", Status: 2}}})
					}
					_ = json.MarshalWrite(w, out)
				default:
					http.NotFound(w, r)
				}
			}))
			defer srv.Close()

			client, err := NewClientWithTimeout(1, srv.URL, "user", "pass", "", nil, nil, true, time.Second, 60*time.Second)
			require.NoError(t, err)

			torrents := []*qbt.Torrent{{Hash: "aaa"}, {Hash: "bbb"}, {Hash: "ccc"}}
			lookup := trackerDetailsFromManager(t.Context(), client, torrents)

			mu.Lock()
			defer mu.Unlock()
			require.Zero(t, hits["/api/v2/torrents/trackers"], "list hydration must never use per-hash torrents/trackers; use torrents/info?includeTrackers on 5.1+ and skip hydration below it")
			require.Equal(t, tc.bulkRequests, hits["/api/v2/torrents/info"], "bulk torrents/info requests")
			for _, torrent := range torrents {
				require.Len(t, lookup.Trackers(torrent.Hash), tc.bulkRequests, "hash %s", torrent.Hash)
			}
		})
	}
}

func TestHealthCheckRetriesCapabilitiesUntilLoaded(t *testing.T) {
	t.Parallel()

	var versionFails atomic.Bool
	versionFails.Store(true)
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "retry-caps", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode})
			_, _ = w.Write([]byte("Ok."))
		case "/api/v2/app/webapiVersion":
			if versionFails.Load() {
				http.Error(w, "busy", http.StatusServiceUnavailable)
				return
			}
			_, _ = w.Write([]byte("2.11.4"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	client, err := NewClientWithTimeout(1, srv.URL, "user", "pass", "", nil, nil, true, time.Second, 60*time.Second)
	require.NoError(t, err, "a transient capability failure must not block client creation")
	require.Empty(t, client.GetWebAPIVersion())
	require.False(t, client.trackerManager().SupportsIncludeTrackers())

	client.updateHealthStatus(true)
	versionFails.Store(false)

	require.NoError(t, client.HealthCheck(t.Context()))
	require.Equal(t, "2.11.4", client.GetWebAPIVersion())
	require.True(t, client.trackerManager().SupportsIncludeTrackers(), "the health check must apply the capability to the tracker manager")
}

func TestSyncPeersSerializesConcurrentReaders(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		const hash = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
		const stalePeer = "192.0.2.9:9"

		var mu sync.Mutex
		ridsSent := make(map[string]int)
		requests := 0
		newestRid := int64(0)
		secondRequest := make(chan struct{})

		served := func(rid int64) {
			mu.Lock()
			defer mu.Unlock()
			newestRid = max(newestRid, rid)
		}

		qbtClient := newInProcessQbtClient(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			rid := r.URL.Query().Get("rid")

			mu.Lock()
			ridsSent[rid]++
			requests++
			first := requests == 1
			if requests == 2 {
				close(secondRequest)
			}
			mu.Unlock()

			w.Header().Set("Content-Type", "application/json")

			if first {
				select {
				case <-secondRequest:
				case <-time.After(200 * time.Millisecond):
				}
				served(1)
				_, _ = w.Write([]byte(`{"rid":1,"full_update":true,"peers":{"192.0.2.1:1":{"ip":"192.0.2.1"},"` + stalePeer + `":{"ip":"192.0.2.9"}}}`))
				return
			}

			served(2)
			if rid == "0" {
				_, _ = w.Write([]byte(`{"rid":2,"full_update":true,"peers":{"192.0.2.1:1":{"ip":"192.0.2.1"}}}`))
				return
			}
			_, _ = w.Write([]byte(`{"rid":2,"peers_removed":["` + stalePeer + `"]}`))
		}))

		client := &Client{
			api:             qbtClient,
			peerSyncManager: make(map[infohash.Hash]*peerSyncEntry),
		}

		var wg sync.WaitGroup
		for _, callerHash := range []string{hash, strings.ToUpper(hash)} {
			wg.Go(func() {
				_, err := client.SyncPeers(t.Context(), testHash(callerHash))
				require.NoError(t, err)
			})
		}
		wg.Wait()

		mu.Lock()
		wantRid := newestRid
		wantStalePeer := wantRid == 1
		for rid, count := range ridsSent {
			require.Equalf(t, 1, count, "rid %s was sent by %d fetches; concurrent readers shared a rid", rid, count)
		}
		mu.Unlock()

		peers := client.GetOrCreatePeerSyncManager(testHash(hash)).GetPeers()
		require.Equal(t, wantRid, peers.Rid, "rid regressed to an older snapshot")
		if wantStalePeer {
			require.Contains(t, peers.Peers, stalePeer)
		} else {
			require.NotContains(t, peers.Peers, stalePeer, "an older snapshot restored a removed peer")
		}

		peers, err := client.SyncPeers(t.Context(), testHash(hash))
		require.NoError(t, err)
		require.Equal(t, int64(2), peers.Rid)
		require.NotContains(t, peers.Peers, stalePeer, "a removal from an incremental update was lost")
	})
}

func TestSyncPeersLeavesWhenCallerGoesAway(t *testing.T) {
	const hash = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

	fetchStarted := make(chan struct{})
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		close(fetchStarted)
		<-release
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"rid":1,"full_update":true,"peers":{}}`))
	}))
	t.Cleanup(srv.Close)
	t.Cleanup(func() { close(release) })

	client := &Client{
		api:             qbt.NewClient(qbt.Config{Host: srv.URL, Timeout: 60}),
		peerSyncManager: make(map[infohash.Hash]*peerSyncEntry),
	}

	ctx, cancel := context.WithCancel(t.Context())
	errs := make(chan error, 1)
	go func() {
		_, err := client.SyncPeers(ctx, testHash(hash))
		errs <- err
	}()

	<-fetchStarted
	cancel()

	select {
	case err := <-errs:
		require.ErrorIs(t, err, context.Canceled)
	case <-time.After(5 * time.Second):
		t.Fatal("SyncPeers kept waiting for a fetch after its caller went away")
	}
}

func TestSyncUpdateMovesCountsGenerationOnlyForCountedChanges(t *testing.T) {
	t.Parallel()

	client := &Client{instanceID: 1}
	update := func(changes qbt.MainDataChanges) qbt.SyncUpdate {
		u := syncsnap.Update(t)
		u.Changes = changes
		return u
	}

	client.handleSyncUpdate(update(qbt.MainDataChanges{ServerState: true}))
	require.Zero(t, client.countsGen.Load(), "a server-state sync keeps the cached counts")

	client.handleSyncUpdate(update(qbt.MainDataChanges{ServerState: true, Tags: true}))
	require.Equal(t, uint64(1), client.countsGen.Load(), "a tag change invalidates the cached counts")
}

func TestSyncUpdateSkipsCountsGenOnVolatileOnlyChanges(t *testing.T) {
	t.Parallel()

	const (
		hash1 = "1111111111111111111111111111111111111111"
		hash2 = "2222222222222222222222222222222222222222"
		hash3 = "3333333333333333333333333333333333333333"
	)

	base := []qbt.Torrent{
		{
			Hash:          hash1,
			Name:          "Alpha",
			State:         qbt.TorrentStateDownloading,
			Category:      "movies",
			Tags:          "permaseed",
			Size:          1000,
			ContentPath:   "/data/alpha",
			Tracker:       "https://tracker.example.invalid/announce",
			TrackersCount: 1,
		},
		{
			Hash:          hash2,
			Name:          "Beta",
			State:         qbt.TorrentStateUploading,
			Category:      "tv",
			Tags:          "cross-seed",
			Size:          2000,
			ContentPath:   "/data/beta",
			Tracker:       "https://tracker.example.invalid/announce",
			TrackersCount: 1,
		},
	}

	source := syncsnap.NewSource()
	client := &Client{instanceID: 1}
	client.handleSyncUpdate(source.Update(t, base...))
	require.Equal(t, uint64(1), client.countsGen.Load(), "initial sync sets countsGen")

	client.handleSyncUpdate(source.Partial(t, `{"rid":2,"torrents":{"`+hash1+`":{"dlspeed":5000,"upspeed":1000,"eta":120,"progress":0.5,"downloaded":500,"uploaded":250,"downloaded_session":500,"uploaded_session":250,"ratio":0.5,"last_activity":1700000100,"seeding_time":10,"time_active":60,"amount_left":500,"completed":500,"num_seeds":5,"num_leechs":2,"num_complete":10,"num_incomplete":3,"availability":1.0,"reannounce":1800,"popularity":1.5,"pieces_have":5,"total_wasted":0,"connections_count":7}}}`))
	require.Equal(t, uint64(1), client.countsGen.Load(), "volatile-only torrent updates must not invalidate counts")

	countedCases := []struct {
		name    string
		partial string
	}{
		{name: "state", partial: `{"rid":2,"torrents":{"` + hash1 + `":{"state":"uploading"}}}`},
		{name: "category", partial: `{"rid":2,"torrents":{"` + hash1 + `":{"category":"tv"}}}`},
		{name: "tags", partial: `{"rid":2,"torrents":{"` + hash1 + `":{"tags":"permaseed, new"}}}`},
		{name: "size", partial: `{"rid":2,"torrents":{"` + hash1 + `":{"size":4096}}}`},
		{name: "content_path", partial: `{"rid":2,"torrents":{"` + hash1 + `":{"content_path":"/data/moved"}}}`},
		{name: "tracker", partial: `{"rid":2,"torrents":{"` + hash1 + `":{"tracker":"https://other.example.invalid/announce"}}}`},
		{name: "trackers_count", partial: `{"rid":2,"torrents":{"` + hash1 + `":{"trackers_count":2}}}`},
		{name: "torrent_added", partial: `{"rid":2,"torrents":{"` + hash3 + `":{"added_on":1700000000,"name":"Gamma","state":"stalledUP","size":500}}}`},
		{name: "torrent_removed", partial: `{"rid":2,"torrents_removed":["` + hash2 + `"]}`},
		{name: "categories_change", partial: `{"rid":2,"categories":{"books":{"name":"books"}}}`},
		{name: "tags_change", partial: `{"rid":2,"tags":["extra"]}`},
		{name: "trackers_change", partial: `{"rid":2,"trackers":{"https://other.example.invalid/announce":["` + hash1 + `"]}}`},
	}

	for _, tc := range countedCases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			src := syncsnap.NewSource()
			c := &Client{instanceID: 1}
			c.handleSyncUpdate(src.Update(t, base...))
			before := c.countsGen.Load()

			c.handleSyncUpdate(src.Partial(t, tc.partial))
			require.Equal(t, before+1, c.countsGen.Load(), "%s change must invalidate counts", tc.name)
		})
	}

	t.Run("full_update_always_invalidates", func(t *testing.T) {
		t.Parallel()

		src := syncsnap.NewSource()
		c := &Client{instanceID: 1}
		c.handleSyncUpdate(src.Update(t, base...))
		before := c.countsGen.Load()

		c.fullUpdate.Store(true)
		c.handleSyncUpdate(src.Partial(t, `{"rid":2,"torrents":{"`+hash1+`":{"dlspeed":100}}}`))
		require.Equal(t, before+1, c.countsGen.Load(), "full update must invalidate counts")
	})
}

func TestSharedContentPathsCarriedAcrossVolatileSyncAndClearedOnStructuralSync(t *testing.T) {
	t.Parallel()

	const (
		hashShared1 = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
		hashShared2 = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
		hashUnique  = "cccccccccccccccccccccccccccccccccccccccc"
	)

	src := syncsnap.NewSource()
	client := &Client{instanceID: 1}

	u1 := src.Update(t,
		qbt.Torrent{Hash: hashShared1, ContentPath: "/data/shared", Size: 100, State: qbt.TorrentStateUploading},
		qbt.Torrent{Hash: hashShared2, ContentPath: "/data/shared", Size: 200, State: qbt.TorrentStateUploading},
		qbt.Torrent{Hash: hashUnique, ContentPath: "/data/unique", Size: 50, State: qbt.TorrentStateDownloading},
	)
	client.handleSyncUpdate(u1)

	cached1 := client.sharedContentPaths(u1.Snapshot)
	require.NotNil(t, cached1)
	require.Equal(t, 1, cached1.numGroups)
	require.Equal(t, cached1, client.cachedSharedContentPaths(u1.Snapshot))

	u2 := src.Partial(t, `{"rid":2,"torrents":{"`+hashUnique+`":{"dlspeed":999}}}`)
	client.handleSyncUpdate(u2)
	cached2 := client.cachedSharedContentPaths(u2.Snapshot)
	require.NotNil(t, cached2, "volatile update on unshared torrent must carry sharedPaths forward")
	require.Equal(t, cached1.numGroups, cached2.numGroups)

	u3 := src.Partial(t, `{"rid":3,"torrents":{"`+hashShared1+`":{"upspeed":42}}}`)
	client.handleSyncUpdate(u3)
	require.Nil(t, client.cachedSharedContentPaths(u3.Snapshot), "volatile update on shared torrent must drop stale pointer map")

	cached3 := client.sharedContentPaths(u3.Snapshot)
	require.NotNil(t, cached3)
	require.Equal(t, 1, cached3.numGroups)

	u4 := src.Partial(t, `{"rid":4,"torrents":{"`+hashShared1+`":{"content_path":"/data/moved"}}}`)
	client.handleSyncUpdate(u4)
	require.Nil(t, client.cachedSharedContentPaths(u4.Snapshot), "structural change must clear sharedPaths")
	cached4 := client.sharedContentPaths(u4.Snapshot)
	require.NotNil(t, cached4)
	require.Equal(t, 0, cached4.numGroups)

	older := client.sharedContentPaths(u3.Snapshot)
	require.NotNil(t, older)
	require.Equal(t, 1, older.numGroups, "a request that loaded u3 before the sync must not get the groups of u4")
}
