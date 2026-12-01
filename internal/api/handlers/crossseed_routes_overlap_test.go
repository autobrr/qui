// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseedroute"
)

type heldHealthCheck struct {
	hold     atomic.Bool
	arrived  chan struct{}
	released chan struct{}
}

func (h *heldHealthCheck) qBittorrent(t *testing.T, listed string) string {
	t.Helper()
	list := diskListing(map[string]string{listed: listed})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			_, _ = w.Write([]byte("Ok."))
		case "/api/v2/app/webapiVersion":
			if h.hold.CompareAndSwap(true, false) {
				close(h.arrived)
				<-h.released
			}
			_, _ = w.Write([]byte("2.11.2"))
		case "/api/v2/app/getDirectoryContent":
			status, entries := list(r.URL.Query().Get("dirPath"), r.URL.Query().Get("mode"))
			if status != http.StatusOK {
				http.Error(w, "no", status)
				return
			}
			_ = json.NewEncoder(w).Encode(entries)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv.URL
}

func waitsForAHealthCheck() bool {
	stacks := make([]byte, 1<<20)
	return strings.Contains(string(stacks[:runtime.Stack(stacks, true)]), "qbittorrent.instanceLock.lockWithin")
}

type routeTestAnswer struct {
	result *crossseedroute.TestResult
	err    error
}

func TestCrossSeedRouteTestUsesTheResultOfAHealthCheckThatRunsAtTheSameTime(t *testing.T) {
	f := newRouteFixture(t)
	links := filepath.Join(t.TempDir(), "links")
	check := &heldHealthCheck{arrived: make(chan struct{}), released: make(chan struct{})}
	source := f.source("library", models.FilesystemModeLocal, links)
	crossSeed := f.instance("seeds", check.qBittorrent(t, links), models.FilesystemModeNone)
	require.NoError(t, f.routes.CheckAvailable(t.Context(), crossSeed.ID, false))
	client, err := f.clients.GetClientOffline(t.Context(), crossSeed.ID)
	require.NoError(t, err)
	require.False(t, client.IsHealthy(), "a failed first sync leaves the client unhealthy, so the next lookup runs a health check")

	release := sync.OnceFunc(func() { close(check.released) })
	t.Cleanup(release)
	check.hold.Store(true)
	healthChecked := make(chan error, 1)
	go func() {
		_, err := f.clients.GetClient(context.WithoutCancel(t.Context()), crossSeed.ID)
		healthChecked <- err
	}()
	<-check.arrived
	answered := make(chan routeTestAnswer, 1)
	go func() {
		result, err := f.routes.Test(t.Context(), &models.CrossSeedRoute{SourceInstanceID: source.ID, CrossSeedInstanceID: crossSeed.ID})
		answered <- routeTestAnswer{result, err}
	}()
	for !waitsForAHealthCheck() {
		select {
		case answer := <-answered:
			t.Fatalf("the route test answered while a health check ran: %+v, %v", answer.result, answer.err)
		default:
			runtime.Gosched()
		}
	}
	release()

	require.NoError(t, <-healthChecked)
	answer := <-answered
	require.NoError(t, answer.err)
	assert.Empty(t, answer.result.Unavailable)
	require.Len(t, answer.result.Rows, 1)
	assert.Equal(t, crossseedroute.TestSees, answer.result.Rows[0].Result)
}
