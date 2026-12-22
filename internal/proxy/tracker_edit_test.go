// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package proxy

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

const otherUnregisteredURL = "https://other.example.invalid/announce"

func (r *proxyRig) unregisteredPair() {
	r.t.Helper()
	a := r.perRelease(proxyHashA, "tv")
	a.Trackers = unregisteredTracker
	b := r.perRelease(proxyHashB, "tv")
	b.SavePath = r.p("torrents/tv/Show.S01E02-GRP")
	b.Trackers = []qbt.TorrentTracker{{Url: otherUnregisteredURL, Status: qbt.TrackerStatusNotWorking, Message: "Unregistered torrent"}}
	r.add(a, b)
	r.watchTrackerHealth(proxyHashA, proxyHashB)
}

func (r *proxyRig) router() func(method, path, body string) *httptest.ResponseRecorder {
	keys := models.NewClientAPIKeyStore(r.db)
	key, _, err := keys.Create(r.t.Context(), "sonarr", r.instanceID)
	require.NoError(r.t, err)
	r.handler.clientAPIKeyStore = keys
	router := chi.NewRouter()
	r.handler.Routes(router)
	return func(method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequestWithContext(r.t.Context(), method, "/proxy/"+key+"/api/v2/"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}
}

func TestAProxiedTrackerEditThatQBittorrentRefusesKeepsUnregisteredSince(t *testing.T) {
	t.Parallel()
	r := newProxyRig(t)
	r.unregisteredPair()
	sm := r.handler.syncManager
	edits := sm.Edits(r.instanceID)

	refused := r.post(r.handler.handleEditTracker, "torrents/editTracker",
		url.Values{"hash": {proxyHashB}, "origUrl": {unregisteredURL}, "newUrl": {replacementURL}}.Encode())
	accepted := r.post(r.handler.handleEditTracker, "torrents/editTracker",
		url.Values{"hash": {proxyHashA}, "origUrl": {unregisteredURL}, "newUrl": {replacementURL}}.Encode())

	require.Equal(t, http.StatusConflict, refused.Code, "qBittorrent finds no such tracker on the torrent")
	require.Equal(t, http.StatusNoContent, accepted.Code, "qBittorrent 5 accepts a tracker write with 204")
	r.requireSince(proxyHashB, true, "a refused tracker edit keeps the time")
	r.requireSince(proxyHashA, false, "an accepted tracker edit removes the time")
	require.Equal(t, edits+2, sm.Edits(r.instanceID), "each sent tracker edit moves the edit count, whatever the outcome")
}

func TestAProxiedTrackerEditThroughGETPassesWithNoStep(t *testing.T) {
	t.Parallel()
	r := newProxyRig(t)
	r.unregisteredPair()
	sm := r.handler.syncManager
	send := r.router()
	form := url.Values{"hash": {proxyHashA}, "urls": {replacementURL}}.Encode()
	edits := sm.Edits(r.instanceID)

	get := send(http.MethodGet, "torrents/addTrackers?"+form, "")

	require.Equal(t, http.StatusNoContent, get.Code, get.Body.String())
	require.Equal(t, 1, r.stub.Calls("torrents/addTrackers"), "a GET reaches qBittorrent as before")
	r.requireSince(proxyHashA, true, "qui reads no tracker edit from a GET")
	require.Equal(t, edits, sm.Edits(r.instanceID))

	post := send(http.MethodPost, "torrents/addTrackers", form)

	require.Equal(t, http.StatusNoContent, post.Code, post.Body.String())
	require.Equal(t, 2, r.stub.Calls("torrents/addTrackers"))
	r.requireSince(proxyHashA, false, "the same edit through POST removes the time")
	require.Equal(t, edits+1, sm.Edits(r.instanceID))
}

func TestAProxiedTrackerEditOfEachTorrentRemovesEachUnregisteredSince(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		handle func(h *Handler) http.HandlerFunc
		route  string
		body   string
	}{
		"add trackers to all": {func(h *Handler) http.HandlerFunc { return h.handleAddTrackers }, "torrents/addTrackers",
			"hash=all&" + url.Values{"urls": {replacementURL}}.Encode()},
		"add trackers to a list": {func(h *Handler) http.HandlerFunc { return h.handleAddTrackers }, "torrents/addTrackers",
			url.Values{"hash": {proxyHashA + "|" + strings.ToUpper(proxyHashB)}, "urls": {replacementURL}}.Encode()},
		"remove trackers from *": {func(h *Handler) http.HandlerFunc { return h.handleRemoveTrackers }, "torrents/removeTrackers",
			"hash=*&" + url.Values{"urls": {unregisteredURL + "|" + otherUnregisteredURL}}.Encode()},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newProxyRig(t)
			r.unregisteredPair()

			rec := r.post(tc.handle(r.handler), tc.route, tc.body)

			require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())
			r.requireSince(proxyHashA, false, name)
			r.requireSince(proxyHashB, false, name)
			require.Zero(t, r.unregistered())
		})
	}
}

func TestOnlyTheRemoveRouteReadsStarAsAllTorrents(t *testing.T) {
	t.Parallel()
	values, err := url.ParseQuery("hash=*")
	require.NoError(t, err)
	form := qbtForm(values)
	for name, tc := range map[string]struct {
		star bool
		all  bool
	}{"add or edit": {false, false}, "remove": {true, true}} {
		change, changes, err := trackerEditChange(tc.star)(form)
		require.NoError(t, err, name)
		require.True(t, changes, name)
		require.Equal(t, qbittorrent.ChangeTrackerEdit, change.Kind, name)
		require.Equal(t, tc.all, change.All, name)
		require.Empty(t, change.Hashes, name)
	}
}

func TestAProxiedTrackerEditThatQuiCannotReadIsForwardedWithNoStep(t *testing.T) {
	t.Parallel()
	r := newHeldProxyRig(t)
	sm := r.handler.syncManager
	send := r.router()
	edits := sm.Edits(r.instanceID)

	rec := send(http.MethodPost, "torrents/editTracker", "hash="+heldV1+"&origUrl=%zz")

	require.NotEqual(t, http.StatusBadRequest, rec.Code, "a Hold cannot block a tracker edit, so qui forwards a body that it cannot read")
	require.Equal(t, 1, r.stub.Calls("torrents/editTracker"))
	require.Equal(t, edits, sm.Edits(r.instanceID), "qui runs no step for a body that it cannot read")
}

func TestAProxiedTrackerEditOver10MiBGetsA500(t *testing.T) {
	t.Parallel()
	r := newProxyRigWorker(t, false)
	send := r.router()

	rec := send(http.MethodPost, "torrents/addTrackers", "hash="+proxyHashA+"&urls="+strings.Repeat("a", 10<<20))

	require.Equal(t, http.StatusInternalServerError, rec.Code)
	require.Zero(t, r.stub.Calls("torrents/addTrackers"))
}

func TestABulkTrackerEditInQuiRunsTheStepsForTheAcceptedTorrentsOnly(t *testing.T) {
	t.Parallel()
	r := newProxyRig(t)
	r.unregisteredPair()

	require.NoError(t, r.handler.syncManager.BulkRemoveTrackers(t.Context(), r.instanceID, []string{proxyHashA, proxyHashB}, unregisteredURL))

	require.Equal(t, 2, r.stub.Calls("torrents/removeTrackers"), "one request for each torrent")
	r.requireSince(proxyHashA, false, "qBittorrent accepted the edit of this torrent")
	r.requireSince(proxyHashB, true, "qBittorrent refused the edit of this torrent: it has no such tracker")
	require.Equal(t, 1, r.unregistered())
}

func (r *proxyRig) trackerCounts() map[string]int {
	r.t.Helper()
	response, err := r.handler.syncManager.ListTorrents(r.t.Context(), qbittorrent.TorrentListView{
		InstanceID: r.instanceID, NoRows: true, SidebarCounts: true, CacheOnly: true,
	})
	require.NoError(r.t, err)
	require.NotNil(r.t, response.Counts)
	return response.Counts.Trackers
}

func TestATrackerEditInQuiMovesTheTrackerCountsOfTheAcceptedTorrentsAtOnce(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		edit func(r *proxyRig) error
		want map[string]int
	}{
		"edit tracker": {func(r *proxyRig) error {
			return r.handler.syncManager.EditTorrentTracker(r.t.Context(), r.instanceID, proxyHashA, unregisteredURL, replacementURL)
		}, map[string]int{"new.example.invalid": 1, "other.example.invalid": 1}},
		"add trackers": {func(r *proxyRig) error {
			return r.handler.syncManager.AddTorrentTrackers(r.t.Context(), r.instanceID, proxyHashA, replacementURL)
		}, map[string]int{"tracker.example.invalid": 1, "new.example.invalid": 1, "other.example.invalid": 1}},
		"remove trackers": {func(r *proxyRig) error {
			return r.handler.syncManager.RemoveTorrentTrackers(r.t.Context(), r.instanceID, proxyHashA, unregisteredURL)
		}, map[string]int{"": 1, "other.example.invalid": 1}},
		"bulk edit trackers": {func(r *proxyRig) error {
			return r.handler.syncManager.BulkEditTrackers(r.t.Context(), r.instanceID, []string{proxyHashA}, unregisteredURL, replacementURL)
		}, map[string]int{"new.example.invalid": 1, "other.example.invalid": 1}},
		"bulk add trackers": {func(r *proxyRig) error {
			return r.handler.syncManager.BulkAddTrackers(r.t.Context(), r.instanceID, []string{proxyHashA, proxyHashB}, replacementURL)
		}, map[string]int{"tracker.example.invalid": 1, "new.example.invalid": 2, "other.example.invalid": 1}},
		"bulk remove trackers": {func(r *proxyRig) error {
			return r.handler.syncManager.BulkRemoveTrackers(r.t.Context(), r.instanceID, []string{proxyHashA, proxyHashB}, unregisteredURL)
		}, map[string]int{"": 1, "other.example.invalid": 1}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newProxyRig(t)
			r.unregisteredPair()
			require.Equal(t, map[string]int{"tracker.example.invalid": 1, "other.example.invalid": 1}, r.trackerCounts())

			require.NoError(t, tc.edit(r))
			require.Equal(t, tc.want, r.trackerCounts(), "the counts follow the edit before the next sync")
			require.NoError(t, r.client.SyncOwner().Sync(t.Context()))

			require.Equal(t, tc.want, r.trackerCounts(), "the counts follow the edit before the next Tracker health pass")
		})
	}
}

func TestRemovingOneTrackerURLKeepsTheTorrentUnderTheDomainUntilItsLastURLIsGone(t *testing.T) {
	t.Parallel()
	const domain = "tracker.example.invalid"
	const second = "https://tracker.example.invalid/second"
	r := newProxyRig(t)
	a := r.perRelease(proxyHashA, "tv")
	a.Trackers = []qbt.TorrentTracker{unregisteredTracker[0], {Url: second}, {Url: otherUnregisteredURL}}
	r.add(a)
	r.watchTrackerHealth(proxyHashA)
	sm := r.handler.syncManager
	require.Equal(t, 1, r.trackerCounts()[domain])

	for i, tracker := range []string{second, unregisteredURL} {
		require.NoError(t, sm.RemoveTorrentTrackers(t.Context(), r.instanceID, proxyHashA, tracker))
		counts := r.trackerCounts()
		require.Equal(t, 1-i, counts[domain], "the counts follow each edit before the next sync")
		require.Equal(t, 1, counts["other.example.invalid"])
		filtered, err := sm.ListTorrents(t.Context(), qbittorrent.TorrentListView{
			InstanceID: r.instanceID, CacheOnly: true, Filters: qbittorrent.FilterOptions{Trackers: []string{domain}},
		})
		require.NoError(t, err)
		require.Equal(t, 1-i, filtered.Total)
	}
	require.NoError(t, r.client.SyncOwner().Sync(t.Context()))
	require.Equal(t, map[string]int{"other.example.invalid": 1}, r.trackerCounts())
}

func TestATrackerEditInQuiTakesTheTorrentOutOfItsOldTrackerBeforeQuiKnowsTheTrackers(t *testing.T) {
	t.Parallel()
	r := newProxyRigWorker(t, false)
	a := r.perRelease(proxyHashA, "tv")
	a.Trackers = unregisteredTracker
	r.add(a)
	require.Equal(t, map[string]int{"tracker.example.invalid": 1}, r.trackerCounts())

	require.NoError(t, r.handler.syncManager.EditTorrentTracker(t.Context(), r.instanceID, proxyHashA, unregisteredURL, replacementURL))

	require.NotContains(t, r.trackerCounts(), "tracker.example.invalid", "the sidebar counts the torrent under its old tracker no more")
}

func TestRemovingTheLastTrackerBeforeQuiKnowsTheTrackers(t *testing.T) {
	t.Parallel()
	r := newProxyRigWorker(t, false)
	r.stub.PartialUpdates = true
	a := r.perRelease(proxyHashA, "tv")
	a.Trackers = unregisteredTracker
	r.add(a)
	sm := r.handler.syncManager
	require.Equal(t, map[string]int{"tracker.example.invalid": 1}, r.trackerCounts())

	require.NoError(t, sm.RemoveTorrentTrackers(t.Context(), r.instanceID, proxyHashA, unregisteredURL))

	require.Equal(t, map[string]int{"": 1}, r.trackerCounts())
	filtered, err := sm.ListTorrents(t.Context(), qbittorrent.TorrentListView{
		InstanceID: r.instanceID, CacheOnly: true, Filters: qbittorrent.FilterOptions{Trackers: []string{""}},
	})
	require.NoError(t, err)
	require.Equal(t, 1, filtered.Total)
	r.add(a)
	require.Equal(t, map[string]int{"tracker.example.invalid": 1}, r.trackerCounts(), "the URL was restored before the first sync, so the count and primary never changed")
}
