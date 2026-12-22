// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package proxy

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

func (r *proxyRig) unregisteredSince(hash string) bool {
	r.t.Helper()
	_, ok := r.handler.syncManager.GetTrackerHealthSnapshot(r.instanceID).UnregisteredSince(hash)
	return ok
}

func (r *proxyRig) storedSince() map[string]time.Time {
	r.t.Helper()
	rows, err := models.NewUnregisteredSinceStore(r.db).ListUnregisteredSince(r.t.Context(), r.instanceID)
	require.NoError(r.t, err)
	return rows
}

func newUnregisteredProxyRig(t *testing.T, hashes ...string) *proxyRig {
	t.Helper()
	r := newProxyRigWorker(t, false)
	for _, hash := range hashes {
		torrent := r.perRelease(hash, "tv")
		torrent.Name = "Show.S01E01-GRP-" + hash[:4]
		torrent.Trackers = unregisteredTracker
		r.add(torrent)
	}
	sm := r.handler.syncManager
	sm.SetUnregisteredSinceStore(models.NewUnregisteredSinceStore(r.db))
	sm.StartTrackerHealthRefresh(r.instanceID)
	t.Cleanup(func() { sm.StopTrackerHealthRefresh(r.instanceID) })
	require.Eventually(t, func() bool { return len(r.storedSince()) == len(hashes) }, 10*time.Second, 10*time.Millisecond)
	for _, hash := range hashes {
		require.True(t, r.unregisteredSince(hash), "the first pass starts the time of %s", hash)
	}
	return r
}

func TestAProxiedStopAndStartRemoveTheUnregisteredSinceWithNoPassBetween(t *testing.T) {
	t.Parallel()
	for _, routes := range [][2]string{{"torrents/stop", "torrents/start"}, {"torrents/pause", "torrents/resume"}} {
		t.Run(routes[0], func(t *testing.T) {
			t.Parallel()
			r := newUnregisteredProxyRig(t, proxyHashA)
			send := r.routed()

			require.Equal(t, http.StatusOK, send(routes[0], "hashes="+proxyHashA).Code)
			require.Equal(t, http.StatusOK, send(routes[1], "hashes="+proxyHashA).Code)

			require.Equal(t, 1, r.stub.Calls(routes[0]))
			require.False(t, r.unregisteredSince(proxyHashA), "a proxied stop removes the time at once, as a pause in qui does")
			require.Empty(t, r.storedSince(), "the stored time goes too")
		})
	}
}

func TestAProxiedStopOfAllTorrentsRemovesTheUnregisteredSinceOfEach(t *testing.T) {
	t.Parallel()
	r := newUnregisteredProxyRig(t, proxyHashA, proxyHashB)

	require.Equal(t, http.StatusOK, r.routed()("torrents/stop", "hashes=all").Code)

	require.False(t, r.unregisteredSince(proxyHashA))
	require.False(t, r.unregisteredSince(proxyHashB))
	require.Empty(t, r.storedSince())
}

func TestAStopMovesTheEditCountWhateverTheAnswer(t *testing.T) {
	t.Parallel()
	for name, stop := range map[string]func(r *proxyRig){
		"pause in qui": func(r *proxyRig) {
			require.Error(r.t, r.handler.syncManager.BulkAction(r.t.Context(), r.instanceID, []string{proxyHashA}, "pause"))
		},
		"proxied stop": func(r *proxyRig) {
			rec := r.routed()("torrents/stop", "hashes="+proxyHashA)
			require.Equal(r.t, http.StatusConflict, rec.Code, "the client gets the answer of qBittorrent")
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newUnregisteredProxyRig(t, proxyHashA)
			edits := r.handler.syncManager.Edits(r.instanceID)
			r.stub.Reject = http.StatusConflict

			stop(r)

			require.Equal(t, 1, r.stub.Writes("torrents/stop")+r.stub.Writes("torrents/pause"), "the stop reaches qBittorrent")
			require.Greater(t, r.handler.syncManager.Edits(r.instanceID), edits, "a sent stop moves the edit count")
			require.True(t, r.unregisteredSince(proxyHashA), "a refused stop keeps the time")
		})
	}
}

func TestAProxiedStopThatQuiCannotReadPassesThroughWithNoStep(t *testing.T) {
	t.Parallel()
	for name, req := range map[string]struct{ method, contentType, body string }{
		"a GET":                           {http.MethodGet, "application/x-www-form-urlencoded", ""},
		"a multipart body it cannot read": {http.MethodPost, "multipart/form-data; boundary=nothere", "hashes=" + proxyHashA},
		"a body of another media type":    {http.MethodPost, "application/json", `{"hashes":"` + proxyHashA + `"}`},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newUnregisteredProxyRig(t, proxyHashA)
			edits := r.handler.syncManager.Edits(r.instanceID)

			rec := r.routedAs()(req.method, "torrents/stop", req.contentType, req.body)

			require.NotEqual(t, http.StatusMethodNotAllowed, rec.Code, rec.Body.String())
			require.Equal(t, 1, r.stub.Calls("torrents/stop"), "the request reaches qBittorrent")
			require.Equal(t, edits, r.handler.syncManager.Edits(r.instanceID), "qui runs no Change")
			require.True(t, r.unregisteredSince(proxyHashA), "qui keeps the time")
		})
	}
}

func TestAProxiedStopThatQuiCannotReadPassesAHeldTorrent(t *testing.T) {
	t.Parallel()
	r := newHeldProxyRig(t)

	rec := r.routedAs()(http.MethodPost, "torrents/stop", "multipart/form-data; boundary=nothere", "hashes="+heldV1)

	require.Equal(t, http.StatusOK, rec.Code, "a stop moves no file, so qui does not refuse a body it cannot read: %s", rec.Body.String())
	require.Equal(t, 1, r.stub.Calls("torrents/stop"))
}

func TestAStopThatTheClientLeavesAfterQBittorrentAcceptsItRemovesTheStoredTime(t *testing.T) {
	t.Parallel()
	r := newUnregisteredProxyRig(t, proxyHashA)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	actor := qbittorrent.Actor{Kind: qbittorrent.ActorClientProxy}

	err := r.handler.syncManager.Write(ctx, r.instanceID, qbittorrent.Change{Kind: qbittorrent.ChangeStop}.On([]string{proxyHashA}), actor,
		func(context.Context) (qbittorrent.Sent, error) {
			cancel()
			return qbittorrent.Sent{Accepted: true}, nil
		})

	require.NoError(t, err)
	require.False(t, r.unregisteredSince(proxyHashA))
	require.Empty(t, r.storedSince(), "the client left after qBittorrent accepted the stop, and the stored time goes too")
}
