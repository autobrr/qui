// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package jackett

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestRetryDoStopsWhenContextEnds(t *testing.T) {
	t.Parallel()

	arrived := make(chan struct{}, 1)
	server := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		select {
		case arrived <- struct{}{}:
		default:
		}
		<-r.Context().Done()
	}))
	t.Cleanup(server.Close)

	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	go func() {
		<-arrived
		cancel()
	}()

	client := NewClient(Config{Host: server.URL})
	start := time.Now()
	_, err := client.GetTorrentsCtx(ctx, "tracker", map[string]string{})
	elapsed := time.Since(start)

	require.Error(t, err)
	require.Less(t, elapsed, time.Second, "retry loop kept running after the context ended")
}

func TestRetryDoReleasesConnectionOn5xx(t *testing.T) {
	t.Parallel()

	var mu sync.Mutex
	open := map[net.Conn]bool{}
	var allClosed chan struct{}
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "bad gateway", http.StatusBadGateway)
	}))
	server.Config.ConnState = func(c net.Conn, state http.ConnState) {
		mu.Lock()
		defer mu.Unlock()
		switch state {
		case http.StateNew:
			open[c] = true
		case http.StateClosed, http.StateHijacked:
			delete(open, c)
			if len(open) == 0 && allClosed != nil {
				close(allClosed)
				allClosed = nil
			}
		case http.StateActive, http.StateIdle:
		}
	}
	server.Start()
	t.Cleanup(server.Close)

	client := NewClient(Config{Host: server.URL})
	for range 20 {
		_, err := client.GetTorrentsCtx(t.Context(), "tracker", map[string]string{})
		require.Error(t, err)
	}

	client.http.CloseIdleConnections()

	closed := make(chan struct{})
	mu.Lock()
	if len(open) == 0 {
		close(closed)
	} else {
		allClosed = closed
	}
	mu.Unlock()

	select {
	case <-closed:
	case <-time.After(2 * time.Second):
		t.Fatal("a connection stayed open after its 5xx response")
	}
}

func TestRetryDoReturnsOn5xxWithoutReadingBody(t *testing.T) {
	t.Parallel()

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
		w.(http.Flusher).Flush()
		_, _ = w.Write([]byte("partial"))
		<-r.Context().Done()
	}))
	t.Cleanup(server.Close)

	client := NewClient(Config{Host: server.URL})
	start := time.Now()
	_, err := client.GetTorrentsCtx(t.Context(), "tracker", map[string]string{})
	require.Error(t, err)
	require.Less(t, time.Since(start), 5*time.Second, "drained a 5xx body until the client timeout")
}

func TestBuildURL(t *testing.T) {
	t.Parallel()

	params := map[string]string{"t": "search"}
	cases := []struct {
		name     string
		host     string
		direct   bool
		endpoint string
		want     string
	}{
		{"direct keeps the host path for an empty endpoint", "http://torznab.local/feed/", true, "", "http://torznab.local/feed/?t=search"},
		{"direct keeps the host path for a slash endpoint", "http://torznab.local/feed", true, "/", "http://torznab.local/feed?t=search"},
		{"direct joins a named endpoint", "http://torznab.local/feed", true, "api", "http://torznab.local/feed/api?t=search"},
		{"jackett joins the indexer API path", "http://jackett.local:9117", false, "fake/results/torznab/api", "http://jackett.local:9117/api/v2.0/indexers/fake/results/torznab/api?t=search"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			client := NewClient(Config{Host: tc.host, DirectMode: tc.direct})
			got, err := client.buildURL(tc.endpoint, params)
			require.NoError(t, err)
			require.Equal(t, tc.want, got)
		})
	}
}
