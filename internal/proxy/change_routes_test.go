// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package proxy

import (
	"encoding/json/v2"
	"net/http"
	"net/url"
	"slices"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/pkg/infohash"
)

var qbtWriteEndpoints = []string{
	"app/setPreferences", "app/setCookies", "app/sendTestEmail", "app/shutdown",
	"auth/login", "auth/logout",
	"rss/addFolder", "rss/addFeed", "rss/setFeedURL", "rss/removeItem", "rss/moveItem", "rss/markAsRead",
	"rss/refreshItem", "rss/setRule", "rss/renameRule", "rss/removeRule",
	"search/start", "search/stop", "search/delete", "search/installPlugin", "search/uninstallPlugin",
	"search/enablePlugin", "search/updatePlugins", "search/downloadTorrent",
	"torrentcreator/addTask", "torrentcreator/deleteTask",
	"torrents/add", "torrents/delete", "torrents/start", "torrents/stop", "torrents/pause", "torrents/resume",
	"torrents/recheck", "torrents/reannounce", "torrents/addTrackers", "torrents/editTracker", "torrents/removeTrackers",
	"torrents/addPeers", "torrents/addWebSeeds", "torrents/editWebSeed", "torrents/removeWebSeeds",
	"torrents/increasePrio", "torrents/decreasePrio", "torrents/topPrio", "torrents/bottomPrio", "torrents/filePrio",
	"torrents/setUploadLimit", "torrents/setDownloadLimit", "torrents/setShareLimits",
	"torrents/setLocation", "torrents/setSavePath", "torrents/setDownloadPath", "torrents/rename",
	"torrents/renameFile", "torrents/renameFolder", "torrents/setAutoManagement",
	"torrents/setCategory", "torrents/createCategory", "torrents/editCategory", "torrents/removeCategories",
	"torrents/addTags", "torrents/setTags", "torrents/removeTags", "torrents/createTags", "torrents/deleteTags",
	"torrents/toggleSequentialDownload", "torrents/toggleFirstLastPiecePrio", "torrents/setForceStart",
	"torrents/setSuperSeeding", "torrents/setComment", "torrents/setSSLParameters",
	"transfer/toggleSpeedLimitsMode", "transfer/setSpeedLimitsMode", "transfer/setUploadLimit",
	"transfer/setDownloadLimit", "transfer/banPeers",
	"app/rotateAPIKey", "app/deleteAPIKey", "clientdata/store",
	"rss/cloneRule", "rss/importRules", "rss/setFeedRefreshInterval",
	"torrents/fetchMetadata", "torrents/parseMetadata", "torrents/cancelFetchMetadata",
	"transfer/pauseSession", "transfer/resumeSession", "transfer/setSpeedLimits",
}

var writesThatChangeNoTorrent = []string{
	"app/setCookies", "app/sendTestEmail", "app/shutdown",
	"auth/login", "auth/logout",
	"rss/addFolder", "rss/addFeed", "rss/setFeedURL", "rss/removeItem", "rss/moveItem", "rss/markAsRead",
	"rss/refreshItem", "rss/setRule", "rss/renameRule", "rss/removeRule",
	"search/start", "search/stop", "search/delete", "search/installPlugin", "search/uninstallPlugin",
	"search/enablePlugin", "search/updatePlugins", "search/downloadTorrent",
	"torrentcreator/addTask", "torrentcreator/deleteTask",
	"torrents/add", "torrents/start", "torrents/resume",
	"torrents/recheck", "torrents/reannounce",
	"torrents/addPeers", "torrents/addWebSeeds", "torrents/editWebSeed", "torrents/removeWebSeeds",
	"torrents/increasePrio", "torrents/decreasePrio", "torrents/topPrio", "torrents/bottomPrio",
	"torrents/setUploadLimit", "torrents/setDownloadLimit", "torrents/setShareLimits", "torrents/createCategory",
	"torrents/addTags", "torrents/setTags", "torrents/removeTags", "torrents/createTags", "torrents/deleteTags",
	"torrents/toggleSequentialDownload", "torrents/toggleFirstLastPiecePrio", "torrents/setForceStart",
	"torrents/setSuperSeeding", "torrents/setComment", "torrents/setSSLParameters",
	"transfer/toggleSpeedLimitsMode", "transfer/setSpeedLimitsMode", "transfer/setUploadLimit",
	"transfer/setDownloadLimit", "transfer/banPeers",
	"app/rotateAPIKey", "app/deleteAPIKey", "clientdata/store",
	"rss/cloneRule", "rss/importRules", "rss/setFeedRefreshInterval",
	"torrents/fetchMetadata", "torrents/parseMetadata", "torrents/cancelFetchMetadata",
	"transfer/pauseSession", "transfer/resumeSession", "transfer/setSpeedLimits",
}

var changesThatPassAHold = []string{
	"torrents/stop", "torrents/pause", "torrents/addTrackers", "torrents/editTracker", "torrents/removeTrackers",
}

func TestProxyParsesEachQBittorrentWriteThatCanChangeATorrent(t *testing.T) {
	t.Parallel()
	for _, endpoint := range slices.Concat(writesThatChangeNoTorrent, changesThatPassAHold) {
		require.Contains(t, qbtWriteEndpoints, endpoint, "a listed write is a qBittorrent write endpoint")
	}
	r := newHeldProxyRig(t)
	send := r.routed()
	body := url.Values{
		"hashes": {heldV1}, "hash": {heldV1}, "id": {heldV1}, "deleteFiles": {"false"},
		"location": {r.p("torrents/movies")}, "path": {r.p("torrents/movies")}, "category": {"tv"},
		"categories": {"tv"}, "savePath": {r.p("torrents/tv2")}, "enable": {"true"}, "name": {"New"},
		"oldPath": {"Show.S01E01.mkv"}, "newPath": {"b.mkv"}, "priority": {"0"},
		"json": {`{"save_path":` + jsonString(t, r.p("torrents/moved")) + `}`},
	}.Encode()

	for _, endpoint := range qbtWriteEndpoints {
		edits := r.handler.syncManager.Edits(r.instanceID)
		rec := send(endpoint, body)
		if slices.Contains(changesThatPassAHold, endpoint) {
			require.NotEqual(t, http.StatusServiceUnavailable, rec.Code, "%s passes a held torrent: %s", endpoint, rec.Body.String())
			require.Equal(t, 1, r.stub.Calls(endpoint), "%s passes a held torrent and reaches qBittorrent", endpoint)
			require.Greater(t, r.handler.syncManager.Edits(r.instanceID), edits, "%s runs as a Change", endpoint)
			continue
		}
		if slices.Contains(writesThatChangeNoTorrent, endpoint) {
			require.NotContains(t, []int{http.StatusConflict, http.StatusServiceUnavailable}, rec.Code,
				"%s changes no torrent, so the proxy forwards it: %s", endpoint, rec.Body.String())
			if endpoint != "auth/login" {
				require.Equal(t, 1, r.stub.Calls(endpoint), "%s reaches qBittorrent", endpoint)
			}
			continue
		}
		require.Equal(t, http.StatusConflict, rec.Code,
			"%s can change a torrent: parse it into a qbittorrent.Change, or list it in writesThatChangeNoTorrent", endpoint)
		require.Zero(t, r.stub.Calls(endpoint), endpoint)
	}
}

func preferencesForm(prefs string) string {
	return url.Values{"json": {prefs}}.Encode()
}

func jsonString(t *testing.T, value string) string {
	t.Helper()
	encoded, err := json.Marshal(value)
	require.NoError(t, err)
	return string(encoded)
}

func TestProxyRefusesAPreferenceSaveWithANewDefaultPathWhileAHeldTorrentUsesAutoTMM(t *testing.T) {
	t.Parallel()
	for name, prefs := range map[string]string{
		"new save path":                           `{"save_path":"/data/moved-by-proxy"}`,
		"new download path":                       `{"temp_path":"/data/incomplete-elsewhere"}`,
		"new save path and another preference":    `{"save_path":"/data/moved-by-proxy","dht":false}`,
		"relocate on default save path change":    `{"save_path_changed_tmm_enabled":true,"save_path":"/data/moved-by-proxy"}`,
		"switch to manual on default path change": `{"save_path_changed_tmm_enabled":false,"save_path":"/data/moved-by-proxy"}`,
		"null save path":                          `{"save_path":null}`,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newHeldProxyRig(t)

			rec := r.post(r.handler.handleSetPreferences, "app/setPreferences", preferencesForm(prefs))

			require.Equal(t, http.StatusConflict, rec.Code)
			require.Equal(t, "a Transfer holds this torrent\n", rec.Body.String())
			require.Zero(t, r.stub.Calls("app/setPreferences"), "qBittorrent gets no preference of the request")
		})
	}
}

func TestProxyRefusesAPreferenceSaveWithANewDefaultPathWhileAShareHoldsAnAutoTMMHelperTorrent(t *testing.T) {
	t.Parallel()
	r := newProxyRigWorker(t, false)
	helper := r.perRelease(helperV1, "")
	helper.AutoTMM = true
	r.add(helper)
	store, err := transfer.NewStore(t.Context(), r.db)
	require.NoError(t, err)
	require.NoError(t, store.RegisterHelper(t.Context(), transfer.Helper{
		InstanceID: r.instanceID, Hash: mustHash(t, helperV1), Random: []byte("salt"), Owner: transfer.OwnerShare, OwnerID: 1,
	}))
	r.handler.syncManager.SetHolds(store)

	rec := r.post(r.handler.handleSetPreferences, "app/setPreferences", preferencesForm(`{"save_path":"/data/moved-by-proxy"}`))

	require.Equal(t, http.StatusConflict, rec.Code)
	require.Equal(t, "qui added this torrent for a Transfer or a Share\n", rec.Body.String())
	require.Zero(t, r.stub.Calls("app/setPreferences"))
}

func TestProxyForwardsAPreferenceSaveThatMovesNoHeldTorrent(t *testing.T) {
	t.Parallel()
	current := func(t *testing.T, r *proxyRig) string {
		return `{"save_path":` + jsonString(t, r.p("torrents")) + `,"temp_path":` + jsonString(t, r.p("torrents/incomplete")) + `,"dht":false}`
	}
	for name, tc := range map[string]struct {
		prefs  func(t *testing.T, r *proxyRig) string
		manual bool
	}{
		"current save path and download path": {prefs: current},
		"neither path":                        {prefs: func(*testing.T, *proxyRig) string { return `{"dht":false}` }},
		"held torrent in manual mode":         {prefs: func(*testing.T, *proxyRig) string { return `{"save_path":"/data/moved-by-proxy"}` }, manual: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newHeldProxyRig(t)
			if tc.manual {
				r.stub.Edit(heldV1, func(torrent *qbtstub.Torrent) { torrent.AutoTMM = false })
			}

			rec := r.post(r.handler.handleSetPreferences, "app/setPreferences", preferencesForm(tc.prefs(t, r)))

			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			require.Equal(t, 1, r.stub.Calls("app/setPreferences"))
		})
	}
}

func TestProxyForwardsAPreferenceSaveWithNoRequestToQBittorrentWhenNothingIsHeld(t *testing.T) {
	t.Parallel()
	r := newProxyRigWorker(t, false)
	torrent := r.perRelease(freeHash, "tv")
	torrent.AutoTMM = true
	r.add(torrent)
	r.handler.syncManager.SetHolds(emptyHolds{})
	before := r.stub.Requests()

	rec := r.post(r.handler.handleSetPreferences, "app/setPreferences", preferencesForm(`{"save_path":"/data/moved-by-proxy"}`))

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, 1, r.stub.Calls("app/setPreferences"))
	require.Equal(t, before+1, r.stub.Requests(), "qui sends qBittorrent only the request itself")
}

type emptyHolds struct{}

func (emptyHolds) HoldsAny(int) bool { return false }

func (emptyHolds) Hold(int, infohash.Hash, qbittorrent.Actor) error { return nil }

func TestProxyAnswersAPreferenceSaveWhileATorrentIsHeld(t *testing.T) {
	t.Parallel()

	t.Run("503 when qui cannot read the preferences", func(t *testing.T) {
		t.Parallel()
		r := newHeldProxyRig(t)
		r.stub.PreferencesStatus = http.StatusInternalServerError

		rec := r.post(r.handler.handleSetPreferences, "app/setPreferences", preferencesForm(`{"save_path":"/data/moved-by-proxy"}`))

		require.Equal(t, http.StatusServiceUnavailable, rec.Code)
		require.Zero(t, r.stub.Calls("app/setPreferences"))
	})

	t.Run("400 when qui cannot read the json field", func(t *testing.T) {
		t.Parallel()
		r := newHeldProxyRig(t)

		rec := r.post(r.handler.handleSetPreferences, "app/setPreferences", preferencesForm(`{"save_path":`))

		require.Equal(t, http.StatusBadRequest, rec.Code)
		require.Zero(t, r.stub.Calls("app/setPreferences"))
	})
}

func TestProxiedWriteEndsTheShareOfATorrentWhoseFilesItCanChange(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name     string
		endpoint string
		handle   func(*Handler) http.HandlerFunc
		body     func(r *proxyRig) string
		change   qbittorrent.TorrentChange
	}{
		{"delete", "torrents/delete", func(h *Handler) http.HandlerFunc { return h.handleDeleteTorrents },
			func(*proxyRig) string { return "hashes=" + proxyHashA + "&deleteFiles=false" }, qbittorrent.TorrentChangeDelete},
		{"set location", "torrents/setLocation", func(h *Handler) http.HandlerFunc { return h.handleSetLocation },
			func(r *proxyRig) string { return "hashes=" + proxyHashA + "&location=" + r.p("torrents/movies") }, qbittorrent.TorrentChangeMove},
		{"rename file", "torrents/renameFile", func(h *Handler) http.HandlerFunc { return h.handleRenameFile },
			func(*proxyRig) string { return "hash=" + proxyHashA + "&oldPath=Show.S01E01.mkv&newPath=b.mkv" }, qbittorrent.TorrentChangeRename},
		{"set category", "torrents/setCategory", func(h *Handler) http.HandlerFunc { return h.handleSetCategory },
			func(*proxyRig) string { return "hashes=" + proxyHashA + "&category=movies" }, qbittorrent.TorrentChangeMove},
		{"default save path", "app/setPreferences", func(h *Handler) http.HandlerFunc { return h.handleSetPreferences },
			func(*proxyRig) string { return preferencesForm(`{"save_path":"/data/moved-by-proxy"}`) }, qbittorrent.TorrentChangeMove},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			r := newProxyRigWorker(t, false)
			torrent := r.perRelease(proxyHashA, "tv")
			torrent.AutoTMM = true
			r.add(torrent)
			ender := &fakeProxyShareEnder{active: true, stub: r.stub, endpoint: tc.endpoint}
			r.handler.syncManager.SetShareEnder(ender)

			rec := r.post(tc.handle(r.handler), tc.endpoint, tc.body(r))

			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			require.Equal(t, 1, r.stub.Calls(tc.endpoint))
			require.Equal(t, []endedProxyShares{{
				hashes:    []infohash.Hash{mustHash(t, proxyHashA)},
				change:    tc.change,
				stubCalls: 0,
			}}, ender.ended, "the Share ends before qBittorrent gets the write")
		})
	}
}

func TestProxiedWriteThatMovesNoFileKeepsTheShare(t *testing.T) {
	t.Parallel()
	r := newProxyRigWorker(t, false)
	r.add(r.perRelease(proxyHashA, "tv"))
	ender := &fakeProxyShareEnder{active: true, stub: r.stub}
	r.handler.syncManager.SetShareEnder(ender)

	writes := []struct {
		handle   http.HandlerFunc
		endpoint string
		body     string
	}{
		{r.handler.handleSetLocation, "torrents/setLocation", "hashes=" + proxyHashA + "&location=" + r.p("torrents/tv/Show.S01E01-GRP")},
		{r.handler.handleRenameTorrent, "torrents/rename", "hash=" + proxyHashA + "&name=New"},
		{r.handler.handleFilePrio, "torrents/filePrio", "hash=" + proxyHashA + "&id=0&priority=0"},
		{r.handler.handleSetCategory, "torrents/setCategory", "hashes=" + proxyHashA + "&category=movies"},
	}
	for _, write := range writes {
		rec := r.post(write.handle, write.endpoint, write.body)

		require.NotContains(t, []int{http.StatusConflict, http.StatusServiceUnavailable}, rec.Code, write.endpoint)
		require.Equal(t, 1, r.stub.Calls(write.endpoint), write.endpoint)
	}
	require.Empty(t, ender.ended)
}

func TestProxiedWriteThatCanEndNoShareReadsNoTorrentList(t *testing.T) {
	t.Parallel()
	r := newProxyRigWorker(t, false)
	r.add(r.perRelease(proxyHashA, "tv"))
	r.handler.syncManager.SetShareEnder(&fakeProxyShareEnder{active: true, stub: r.stub})
	reads := r.stub.Calls("sync/maindata")

	r.post(r.handler.handleRenameTorrent, "torrents/rename", "hash="+proxyHashA+"&name=New")
	r.post(r.handler.handleFilePrio, "torrents/filePrio", "hash="+proxyHashA+"&id=0&priority=0")

	require.Equal(t, 1, r.stub.Calls("torrents/rename"))
	require.Equal(t, 1, r.stub.Calls("torrents/filePrio"))
	require.Equal(t, reads, r.stub.Calls("sync/maindata"))
}

func TestProxiedWriteToAllTorrentsIsRefusedWhileAShareRunsAndQuiCannotReadTheList(t *testing.T) {
	t.Parallel()
	for _, write := range []struct {
		handle   func(*Handler) http.HandlerFunc
		endpoint string
		body     func(r *proxyRig) string
	}{
		{func(h *Handler) http.HandlerFunc { return h.handleSetLocation }, "torrents/setLocation",
			func(r *proxyRig) string {
				return url.Values{"hashes": {"all"}, "location": {r.p("torrents/movies")}}.Encode()
			}},
		{func(h *Handler) http.HandlerFunc { return h.handleDeleteTorrents }, "torrents/delete",
			func(*proxyRig) string { return "hashes=all&deleteFiles=false" }},
		{func(h *Handler) http.HandlerFunc { return h.handleSetCategory }, "torrents/setCategory",
			func(*proxyRig) string { return "hashes=all&category=movies" }},
	} {
		t.Run(write.endpoint, func(t *testing.T) {
			t.Parallel()
			r := newProxyRigWorker(t, false)
			torrent := r.perRelease(proxyHashA, "tv")
			torrent.AutoTMM = true
			r.add(torrent)
			ender := &fakeProxyShareEnder{active: true, stub: r.stub, endpoint: write.endpoint}
			r.handler.syncManager.SetShareEnder(ender)
			r.stub.FailSyncs = r.stub.Syncs() + 100

			rec := r.post(write.handle(r.handler), write.endpoint, write.body(r))

			require.Equal(t, http.StatusServiceUnavailable, rec.Code, rec.Body.String())
			require.Zero(t, r.stub.Calls(write.endpoint), "qBittorrent gets no write that can move the files of a running Share")
			require.Empty(t, ender.ended)
		})
	}
}
