// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package proxy

import (
	"context"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/filesmanager"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

const (
	unregisteredURL = "https://tracker.example.invalid/announce"
	replacementURL  = "https://new.example.invalid/announce"
)

var unregisteredTracker = []qbt.TorrentTracker{{
	Url: unregisteredURL, Status: qbt.TrackerStatusNotWorking, Message: "Unregistered torrent",
}}

type writeKind struct {
	name    string
	setup   func(r *proxyRig) qbtstub.Torrent
	qui     func(r *proxyRig, sm *qbittorrent.SyncManager) error
	route   string
	handle  func(h *Handler) http.HandlerFunc
	body    func(r *proxyRig) string
	parts   bool
	files   bool
	deleted bool
	edited  bool
	folder  string
	prefs   bool
	stopped bool
}

var quiActor = qbittorrent.Actor{Kind: qbittorrent.ActorUser}

func eachWriteKind() []writeKind {
	return []writeKind{
		{
			name: "delete",
			qui: func(r *proxyRig, sm *qbittorrent.SyncManager) error {
				return sm.DeleteTorrents(r.t.Context(), r.instanceID, []string{proxyHashA}, false, quiActor)
			},
			route: "torrents/delete", handle: func(h *Handler) http.HandlerFunc { return h.handleDeleteTorrents },
			body:  func(*proxyRig) string { return "hashes=" + proxyHashA + "&deleteFiles=false" },
			files: true, deleted: true,
		},
		{
			name: "delete with files",
			qui: func(r *proxyRig, sm *qbittorrent.SyncManager) error {
				return sm.DeleteTorrents(r.t.Context(), r.instanceID, []string{proxyHashA}, true, quiActor)
			},
			route: "torrents/delete", handle: func(h *Handler) http.HandlerFunc { return h.handleDeleteTorrents },
			body:  func(*proxyRig) string { return "hashes=" + proxyHashA + "&deleteFiles=true" },
			files: true, deleted: true, folder: "torrents/tv/Show.S01E01-GRP",
		},
		{
			name:  "delete with files in a multipart body",
			route: "torrents/delete", handle: func(h *Handler) http.HandlerFunc { return h.handleDeleteTorrents },
			body:  func(*proxyRig) string { return "hashes=" + proxyHashA + "&deleteFiles=true" },
			parts: true, files: true, deleted: true, folder: "torrents/tv/Show.S01E01-GRP",
		},
		{
			name: "set location",
			qui: func(r *proxyRig, sm *qbittorrent.SyncManager) error {
				return sm.SetLocation(r.t.Context(), r.instanceID, []string{proxyHashA}, r.p("torrents/movies"), quiActor)
			},
			route: "torrents/setLocation", handle: func(h *Handler) http.HandlerFunc { return h.handleSetLocation },
			body: func(r *proxyRig) string {
				return url.Values{"hashes": {proxyHashA}, "location": {r.p("torrents/movies")}}.Encode()
			},
			files: true, folder: "torrents/tv/Show.S01E01-GRP",
		},
		{
			name:  "set save path",
			route: "torrents/setSavePath", handle: func(h *Handler) http.HandlerFunc { return h.handleSetSavePath },
			body: func(r *proxyRig) string {
				return url.Values{"id": {proxyHashA}, "path": {r.p("torrents/movies")}}.Encode()
			},
			folder: "torrents/tv/Show.S01E01-GRP",
		},
		{
			name: "set download path",
			setup: func(r *proxyRig) qbtstub.Torrent {
				torrent := r.perRelease(proxyHashA, "tv")
				torrent.DownloadPath = r.p("torrents/incomplete/Show.S01E01-GRP")
				torrent.Incomplete = true
				return torrent
			},
			route: "torrents/setDownloadPath", handle: func(h *Handler) http.HandlerFunc { return h.handleSetDownloadPath },
			body: func(r *proxyRig) string {
				return url.Values{"id": {proxyHashA}, "path": {r.p("torrents/incomplete/tv")}}.Encode()
			},
			folder: "torrents/incomplete/Show.S01E01-GRP",
		},
		{
			name: "set category",
			setup: func(r *proxyRig) qbtstub.Torrent {
				return qbtstub.Torrent{Hash: proxyHashA, Name: "Show", SavePath: r.p("torrents/tv"), Category: "tv", AutoTMM: true,
					Layout: qbtstub.NoRootFolder, Files: []string{"Show/Show.S01E01.mkv"}}
			},
			qui: func(r *proxyRig, sm *qbittorrent.SyncManager) error {
				return sm.SetCategory(r.t.Context(), r.instanceID, []string{proxyHashA}, "movies", quiActor)
			},
			route: "torrents/setCategory", handle: func(h *Handler) http.HandlerFunc { return h.handleSetCategory },
			body:   func(*proxyRig) string { return "hashes=" + proxyHashA + "&category=movies" },
			folder: "torrents/tv/Show",
		},
		{
			name:  "Auto TMM on",
			setup: func(r *proxyRig) qbtstub.Torrent { return r.perRelease(proxyHashA, "movies") },
			qui: func(r *proxyRig, sm *qbittorrent.SyncManager) error {
				return sm.SetAutoTMM(r.t.Context(), r.instanceID, []string{proxyHashA}, true, quiActor)
			},
			route: "torrents/setAutoManagement", handle: func(h *Handler) http.HandlerFunc { return h.handleSetAutoManagement },
			body:   func(*proxyRig) string { return "hashes=" + proxyHashA + "&enable=true" },
			folder: "torrents/tv/Show.S01E01-GRP",
		},
		{
			name: "Auto TMM off",
			qui: func(r *proxyRig, sm *qbittorrent.SyncManager) error {
				return sm.SetAutoTMM(r.t.Context(), r.instanceID, []string{proxyHashA}, false, quiActor)
			},
			route: "torrents/setAutoManagement", handle: func(h *Handler) http.HandlerFunc { return h.handleSetAutoManagement },
			body: func(*proxyRig) string { return "hashes=" + proxyHashA + "&enable=false" },
		},
		{
			name: "rename torrent",
			qui: func(r *proxyRig, sm *qbittorrent.SyncManager) error {
				return sm.RenameTorrent(r.t.Context(), r.instanceID, proxyHashA, "New", quiActor)
			},
			route: "torrents/rename", handle: func(h *Handler) http.HandlerFunc { return h.handleRenameTorrent },
			body: func(*proxyRig) string { return "hash=" + proxyHashA + "&name=New" },
		},
		{
			name: "rename file",
			qui: func(r *proxyRig, sm *qbittorrent.SyncManager) error {
				return sm.RenameTorrentFile(r.t.Context(), r.instanceID, proxyHashA, "Show.S01E01.mkv", "Show.S01E01.Renamed.mkv", quiActor)
			},
			route: "torrents/renameFile", handle: func(h *Handler) http.HandlerFunc { return h.handleRenameFile },
			body: func(*proxyRig) string {
				return url.Values{"hash": {proxyHashA}, "oldPath": {"Show.S01E01.mkv"}, "newPath": {"Show.S01E01.Renamed.mkv"}}.Encode()
			},
			files: true,
		},
		{
			name: "rename folder",
			setup: func(r *proxyRig) qbtstub.Torrent {
				torrent := r.perRelease(proxyHashA, "tv")
				torrent.Files = []string{"Extras/clip.mkv"}
				return torrent
			},
			qui: func(r *proxyRig, sm *qbittorrent.SyncManager) error {
				return sm.RenameTorrentFolder(r.t.Context(), r.instanceID, proxyHashA, "Extras", "Bonus", quiActor)
			},
			route: "torrents/renameFolder", handle: func(h *Handler) http.HandlerFunc { return h.handleRenameFolder },
			body: func(*proxyRig) string {
				return url.Values{"hash": {proxyHashA}, "oldPath": {"Extras"}, "newPath": {"Bonus"}}.Encode()
			},
			files: true,
		},
		{
			name: "file priority",
			qui: func(r *proxyRig, sm *qbittorrent.SyncManager) error {
				return sm.SetTorrentFilePriority(r.t.Context(), r.instanceID, proxyHashA, []int{0}, 0, quiActor)
			},
			route: "torrents/filePrio", handle: func(h *Handler) http.HandlerFunc { return h.handleFilePrio },
			body:  func(*proxyRig) string { return "hash=" + proxyHashA + "&id=0&priority=0" },
			files: true,
		},
		{
			name: "edit category",
			setup: func(r *proxyRig) qbtstub.Torrent {
				r.stub.AddCategory("archive", r.p("torrents/old/archive"))
				torrent := r.perRelease(proxyHashA, "archive")
				torrent.SavePath, torrent.AutoTMM = r.p("torrents/old/archive"), true
				return torrent
			},
			qui: func(r *proxyRig, sm *qbittorrent.SyncManager) error {
				return sm.EditCategory(r.t.Context(), r.instanceID, "archive", r.p("torrents/new"), quiActor)
			},
			route: "torrents/editCategory", handle: func(h *Handler) http.HandlerFunc { return h.handleEditCategory },
			body: func(r *proxyRig) string {
				return url.Values{"category": {"archive"}, "savePath": {r.p("torrents/new")}}.Encode()
			},
			folder: "torrents/old",
		},
		{
			name: "set preferences",
			qui: func(r *proxyRig, sm *qbittorrent.SyncManager) error {
				return sm.SetAppPreferences(r.t.Context(), r.instanceID, map[string]any{"dht": false}, quiActor)
			},
			route: "app/setPreferences", handle: func(h *Handler) http.HandlerFunc { return h.handleSetPreferences },
			body:  func(*proxyRig) string { return url.Values{"json": {`{"dht":false}`}}.Encode() },
			prefs: true,
		},
		{
			name: "edit tracker",
			qui: func(r *proxyRig, sm *qbittorrent.SyncManager) error {
				return sm.EditTorrentTracker(r.t.Context(), r.instanceID, proxyHashA, unregisteredURL, replacementURL)
			},
			route: "torrents/editTracker", handle: func(h *Handler) http.HandlerFunc { return h.handleEditTracker },
			body: func(*proxyRig) string {
				return url.Values{"hash": {proxyHashA}, "origUrl": {unregisteredURL}, "newUrl": {replacementURL}}.Encode()
			},
			edited: true,
		},
		{
			name: "add trackers",
			qui: func(r *proxyRig, sm *qbittorrent.SyncManager) error {
				return sm.AddTorrentTrackers(r.t.Context(), r.instanceID, proxyHashA, replacementURL)
			},
			route: "torrents/addTrackers", handle: func(h *Handler) http.HandlerFunc { return h.handleAddTrackers },
			body:   func(*proxyRig) string { return url.Values{"hash": {proxyHashA}, "urls": {replacementURL}}.Encode() },
			edited: true,
		},
		{
			name: "remove trackers",
			qui: func(r *proxyRig, sm *qbittorrent.SyncManager) error {
				return sm.RemoveTorrentTrackers(r.t.Context(), r.instanceID, proxyHashA, unregisteredURL)
			},
			route: "torrents/removeTrackers", handle: func(h *Handler) http.HandlerFunc { return h.handleRemoveTrackers },
			body:   func(*proxyRig) string { return url.Values{"hash": {proxyHashA}, "urls": {unregisteredURL}}.Encode() },
			edited: true,
		},
		{
			name: "stop",
			qui: func(r *proxyRig, sm *qbittorrent.SyncManager) error {
				return sm.BulkAction(r.t.Context(), r.instanceID, []string{proxyHashA}, "pause")
			},
			route: "torrents/stop", handle: func(h *Handler) http.HandlerFunc { return h.handleStop },
			body:    func(*proxyRig) string { return "hashes=" + proxyHashA },
			stopped: true,
		},
		{
			name: "remove categories",
			qui: func(r *proxyRig, sm *qbittorrent.SyncManager) error {
				return sm.RemoveCategories(r.t.Context(), r.instanceID, []string{"movies"}, quiActor)
			},
			route: "torrents/removeCategories", handle: func(h *Handler) http.HandlerFunc { return h.handleRemoveCategories },
			body: func(*proxyRig) string { return "categories=movies" },
		},
	}
}

func (r *proxyRig) unregistered() int {
	r.t.Helper()
	response, err := r.handler.syncManager.ListTorrents(r.t.Context(), qbittorrent.TorrentListView{
		InstanceID: r.instanceID, NoRows: true, SidebarCounts: true, CacheOnly: true,
	})
	require.NoError(r.t, err)
	require.NotNil(r.t, response.Counts)
	return response.Counts.Status["unregistered"]
}

func (r *proxyRig) watchTrackerHealth(hashes ...string) {
	r.t.Helper()
	if len(hashes) == 0 {
		hashes = []string{proxyHashA}
	}
	sm := r.handler.syncManager
	sm.SetUnregisteredSinceStore(models.NewUnregisteredSinceStore(r.db))
	sm.StartTrackerHealthRefresh(r.instanceID)
	r.t.Cleanup(func() { sm.StopTrackerHealthRefresh(r.instanceID) })
	require.Eventually(r.t, func() bool {
		if r.unregistered() != len(hashes) {
			return false
		}
		for _, hash := range hashes {
			if memory, stored := r.since(hash); !memory || !stored {
				return false
			}
		}
		return true
	}, 10*time.Second, 10*time.Millisecond)
}

func (r *proxyRig) since(hash string) (memory, stored bool) {
	r.t.Helper()
	if snapshot := r.handler.syncManager.GetTrackerHealthSnapshot(r.instanceID); snapshot != nil {
		_, memory = snapshot.UnregisteredSince(hash)
	}
	rows, err := models.NewUnregisteredSinceStore(r.db).ListUnregisteredSince(r.t.Context(), r.instanceID)
	require.NoError(r.t, err)
	_, stored = rows[hash]
	return memory, stored
}

func (r *proxyRig) requireSince(hash string, want bool, msg string) {
	r.t.Helper()
	memory, stored := r.since(hash)
	require.Equal(r.t, want, memory, "Unregistered since in memory: %s", msg)
	require.Equal(r.t, want, stored, "the stored row of Unregistered since: %s", msg)
}

func (r *proxyRig) fileListRead() {
	r.t.Helper()
	_, _ = r.handler.syncManager.GetTorrentFiles(r.t.Context(), r.instanceID, proxyHashA, qbittorrent.FileListRead{})
}

func TestAWriteThroughTheProxyLeavesTheStateOfTheSameWriteInQui(t *testing.T) {
	t.Parallel()
	for _, kind := range eachWriteKind() {
		for _, side := range []string{"qui", "proxy"} {
			if side == "qui" && kind.qui == nil || side == "proxy" && kind.route == "" {
				continue
			}
			t.Run(kind.name+" through "+side, func(t *testing.T) {
				t.Parallel()
				r := newProxyRig(t)
				sm := r.handler.syncManager
				sm.SetFilesManager(filesmanager.NewService(r.db))
				torrent := r.perRelease(proxyHashA, "tv")
				if kind.setup != nil {
					torrent = kind.setup(r)
				}
				torrent.Trackers = unregisteredTracker
				r.add(torrent)
				r.watchTrackerHealth()
				r.fileListRead()
				_, err := sm.GetAppPreferences(t.Context(), r.instanceID)
				require.NoError(t, err)
				fileReads, prefReads, edits := r.stub.FileListReads(proxyHashA), r.stub.Calls("app/preferences"), sm.Edits(r.instanceID)

				if side == "qui" {
					require.NoError(t, kind.qui(r, sm))
				} else {
					contentType, body := "application/x-www-form-urlencoded", kind.body(r)
					if kind.parts {
						contentType, body = multipartOf(t, body)
					}
					rec := r.postAs(kind.handle(r.handler), kind.route, contentType, body)
					require.Contains(t, []int{http.StatusOK, http.StatusNoContent}, rec.Code, rec.Body.String())
				}

				r.requireSince(proxyHashA, !kind.deleted && !kind.edited && !kind.stopped, "a delete, a tracker edit and a stop start Unregistered since over")
				wantUnregistered := 1
				if kind.deleted || kind.edited {
					wantUnregistered = 0
				}
				require.Equal(t, wantUnregistered, r.unregistered(), "the Unregistered count of the sidebar")
				r.fileListRead()
				wantFileReads := fileReads
				if kind.files {
					wantFileReads++
				}
				require.Equal(t, wantFileReads, r.stub.FileListReads(proxyHashA), "the next file list read reaches qBittorrent only after a drop")
				_, err = sm.GetAppPreferences(t.Context(), r.instanceID)
				require.NoError(t, err)
				wantPrefReads := prefReads
				if kind.prefs {
					wantPrefReads++
				}
				require.Equal(t, wantPrefReads, r.stub.Calls("app/preferences"), "the next preferences read reaches qBittorrent only after a drop")
				require.Greater(t, sm.Edits(r.instanceID), edits, "each sent Change moves the edit count")
				if kind.folder != "" {
					r.requireGone(kind.folder)
				}
			})
		}
	}
}

func multipartOf(t *testing.T, encoded string) (contentType, body string) {
	t.Helper()
	values, err := url.ParseQuery(encoded)
	require.NoError(t, err)
	var fields [][2]string
	for key, list := range values {
		for _, value := range list {
			fields = append(fields, [2]string{key, value})
		}
	}
	return multipartBody(t, fields...)
}

func TestProxiedSetLocationSendsNoFilesChangedNoticeWhereADeleteSendsOne(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, route string
		handle      func(h *Handler) http.HandlerFunc
		body        func(r *proxyRig) string
		notice      bool
	}{
		{"set location", "torrents/setLocation", func(h *Handler) http.HandlerFunc { return h.handleSetLocation },
			func(r *proxyRig) string {
				return url.Values{"hashes": {proxyHashA}, "location": {r.p("torrents/movies")}}.Encode()
			}, false},
		{"delete", "torrents/delete", func(h *Handler) http.HandlerFunc { return h.handleDeleteTorrents },
			func(*proxyRig) string { return "hashes=" + proxyHashA + "&deleteFiles=false" }, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			r := newProxyRigWorker(t, false)
			r.add(r.perRelease(proxyHashA, "tv"))
			var notices []string
			r.handler.syncManager.SetFilesChangedHandler(func(_ int, hash string) { notices = append(notices, hash) })

			require.Equal(t, http.StatusOK, r.post(tc.handle(r.handler), tc.route, tc.body(r)).Code)

			if tc.notice {
				require.Equal(t, []string{proxyHashA}, notices, "cross-seed forgets what it read of a deleted torrent")
				return
			}
			require.Empty(t, notices, "cross-seed keeps what it read of a moved torrent")
		})
	}
}

func multipartBody(t *testing.T, fields ...[2]string) (contentType, body string) {
	t.Helper()
	var b strings.Builder
	form := multipart.NewWriter(&b)
	for _, field := range fields {
		require.NoError(t, form.WriteField(field[0], field[1]))
	}
	require.NoError(t, form.Close())
	return form.FormDataContentType(), b.String()
}

func TestAProxiedDeleteDropsTheCachedFileListsWhateverItsBody(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name string
		body func(t *testing.T) (contentType, body string)
	}{
		{"all torrents", func(*testing.T) (string, string) {
			return "application/x-www-form-urlencoded", "hashes=all&deleteFiles=false"
		}},
		{"a multipart body", func(t *testing.T) (string, string) {
			return multipartBody(t, [2]string{"hashes", proxyHashA}, [2]string{"deleteFiles", "false"})
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			r := newProxyRigWorker(t, false)
			r.handler.syncManager.SetFilesManager(filesmanager.NewService(r.db))
			r.add(r.perRelease(proxyHashA, "tv"))
			require.Equal(t, http.StatusOK, r.filesThroughProxy(proxyHashA).Code)

			contentType, body := tc.body(t)
			require.Equal(t, http.StatusOK, r.postAs(r.handler.handleDeleteTorrents, "torrents/delete", contentType, body).Code)

			require.Equal(t, http.StatusBadGateway, r.filesThroughProxy(proxyHashA).Code,
				"a file list read of a deleted torrent gets no cached list")
		})
	}
}

func TestAProxiedWriteThatNamesAHybridTorrentByItsOtherHashDropsItsCachedFileList(t *testing.T) {
	t.Parallel()
	r := newProxyRigWorker(t, false)
	r.handler.syncManager.SetFilesManager(filesmanager.NewService(r.db))
	torrent := r.perRelease(proxyHashA, "tv")
	torrent.InfohashV1, torrent.InfohashV2 = proxyHashA, hybridV2
	r.add(torrent)
	require.Equal(t, http.StatusOK, r.filesThroughProxy(proxyHashA).Code)

	require.Equal(t, http.StatusOK, r.post(r.handler.handleDeleteTorrents, "torrents/delete", "hashes="+hybridV2+"&deleteFiles=false").Code)

	require.Equal(t, http.StatusOK, r.filesThroughProxy(proxyHashA).Code)
	require.Equal(t, 2, r.stub.FileListReads(proxyHashA), "the read after the write reaches qBittorrent")
}

const hybridV2 = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaab"

func (r *proxyRig) filesThroughProxy(hash string) *httptest.ResponseRecorder {
	r.t.Helper()
	ctx := context.WithValue(r.t.Context(), ClientAPIKeyContextKey, &models.ClientAPIKey{ClientName: "sonarr", InstanceID: r.instanceID})
	ctx = context.WithValue(ctx, InstanceIDContextKey, r.instanceID)
	req := httptest.NewRequestWithContext(ctx, http.MethodGet, "/proxy/test-key/api/v2/torrents/files?hash="+hash, nil)
	rec := httptest.NewRecorder()
	r.handler.handleTorrentFiles(rec, req)
	return rec
}

func TestAProxiedFilePriorityChangeAnswersTheNextFileListWithTheNewPriority(t *testing.T) {
	t.Parallel()
	r := newProxyRigWorker(t, false)
	r.handler.syncManager.SetFilesManager(filesmanager.NewService(r.db))
	r.add(r.perRelease(proxyHashA, "tv"))
	before := r.filesThroughProxy(proxyHashA)
	require.Equal(t, http.StatusOK, before.Code)
	require.Contains(t, before.Body.String(), `"priority":1`)

	require.Equal(t, http.StatusOK, r.post(r.handler.handleFilePrio, "torrents/filePrio", "hash="+proxyHashA+"&id=0&priority=0").Code)

	after := r.filesThroughProxy(proxyHashA)
	require.Equal(t, http.StatusOK, after.Code)
	require.Contains(t, after.Body.String(), `"priority":0`)
	require.Equal(t, 2, r.stub.FileListReads(proxyHashA), "one new read reaches qBittorrent")
}
