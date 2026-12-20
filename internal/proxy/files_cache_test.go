// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package proxy

import (
	"mime/multipart"
	"net/http"
	"net/url"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/filesmanager"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func TestDelayedRenameDoesNotCacheOldPaths(t *testing.T) {
	t.Parallel()

	const oldName = "Series/Extras/clip.mkv"
	for _, tc := range []struct {
		name, oldPath, newPath, want string
	}{
		{"qui file", oldName, "Series/Extras/new.mkv", "Series/Extras/new.mkv"},
		{"qui folder", "Series/Extras", "Series/Bonus", "Series/Bonus/clip.mkv"},
		{"proxy file", oldName, "Series/Extras/new.mkv", "Series/Extras/new.mkv"},
		{"proxy folder", "Series/Extras", "Series/Bonus", "Series/Bonus/clip.mkv"},
		{"proxy multipart", oldName, "Series/Extras/new.mkv", "Series/Extras/new.mkv"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			r := newProxyRigWorker(t, false)
			r.stub.StaleFileLists = 2
			r.add(qbtstub.Torrent{Hash: proxyHashA, Name: "Series", SavePath: r.p("torrents"), Layout: qbtstub.NoRootFolder,
				Files: []string{oldName, "Series/Extras2/other.mkv", "notes.txt"}})
			sm := r.handler.syncManager
			sm.SetFilesManager(filesmanager.NewService(r.db))
			read := func(freshness qbittorrent.FileListFreshness) string {
				t.Helper()
				files, err := sm.GetTorrentFilesBatch(t.Context(), r.instanceID, []string{proxyHashA}, qbittorrent.FileListRead{Freshness: freshness})
				require.NoError(t, err)
				require.Len(t, files[proxyHashA], 3)
				return files[proxyHashA][0].Name
			}
			require.Equal(t, oldName, read(qbittorrent.FilesUntilChanged()))
			actor := qbittorrent.Actor{Kind: qbittorrent.ActorUser}
			form := url.Values{"hash": {strings.ToUpper(proxyHashA)}, "oldPath": {tc.oldPath}, "newPath": {tc.newPath}}
			switch tc.name {
			case "qui file":
				require.NoError(t, sm.RenameTorrentFile(t.Context(), r.instanceID, proxyHashA, tc.oldPath, tc.newPath, actor))
			case "qui folder":
				require.NoError(t, sm.RenameTorrentFolder(t.Context(), r.instanceID, proxyHashA, tc.oldPath, tc.newPath, actor))
			case "proxy file":
				require.Equal(t, http.StatusOK, r.post(r.handler.handleRenameFile, "torrents/renameFile", form.Encode()).Code)
			case "proxy folder":
				require.Equal(t, http.StatusOK, r.post(r.handler.handleRenameFolder, "torrents/renameFolder", form.Encode()).Code)
			case "proxy multipart":
				var body strings.Builder
				writer := multipart.NewWriter(&body)
				for key := range form {
					require.NoError(t, writer.WriteField(key, form.Get(key)))
				}
				require.NoError(t, writer.Close())
				require.Equal(t, http.StatusOK, r.postAs(r.handler.handleRenameFile, "torrents/renameFile", writer.FormDataContentType(), body.String()).Code)
			}

			require.Equal(t, oldName, read(qbittorrent.FileListFreshness{}))
			require.Equal(t, oldName, read(qbittorrent.FilesFresh()))
			require.NoError(t, r.client.SyncOwner().Sync(t.Context()))
			require.Equal(t, tc.want, read(qbittorrent.FilesUntilChanged()))
			require.Equal(t, tc.want, read(qbittorrent.FilesUntilChangedOrStale()))
			require.Equal(t, 4, r.stub.FileListReads(proxyHashA), "only the first list with the new paths needs a fetch")
		})
	}
}

func TestRejectedProxyRenameDoesNotKeepTheOldPathOutOfTheCache(t *testing.T) {
	t.Parallel()
	r := newProxyRigWorker(t, false)
	torrent := r.perRelease(proxyHashA, "tv")
	torrent.Files = append(torrent.Files, "taken.mkv")
	r.add(torrent)
	sm := r.handler.syncManager
	sm.SetFilesManager(filesmanager.NewService(r.db))

	name := torrent.Files[0]
	form := url.Values{"hash": {proxyHashA}, "oldPath": {name}, "newPath": {"taken.mkv"}}
	require.Equal(t, http.StatusConflict, r.post(r.handler.handleRenameFile, "torrents/renameFile", form.Encode()).Code)
	for range 2 {
		files, err := sm.GetTorrentFiles(t.Context(), r.instanceID, proxyHashA, qbittorrent.FileListRead{})
		require.NoError(t, err)
		require.NotNil(t, files)
		require.Equal(t, name, (*files)[0].Name)
	}
	require.Equal(t, 1, r.stub.FileListReads(proxyHashA))
}

func TestProxyClearsCachedFilesForUppercaseHash(t *testing.T) {
	t.Parallel()

	upper := strings.ToUpper(proxyHashA)
	tests := []struct {
		endpoint string
		handle   func(*Handler) http.HandlerFunc
		body     url.Values
	}{
		{
			endpoint: "torrents/renameFile",
			handle:   func(h *Handler) http.HandlerFunc { return h.handleRenameFile },
			body:     url.Values{"hash": {upper}, "oldPath": {"Show.S01E01.mkv"}, "newPath": {"Show.S01E01.Renamed.mkv"}},
		},
		{
			endpoint: "torrents/setLocation",
			handle:   func(h *Handler) http.HandlerFunc { return h.handleSetLocation },
			body:     url.Values{"hashes": {upper}, "location": {"/downloads/movies"}},
		},
		{
			endpoint: "torrents/delete",
			handle:   func(h *Handler) http.HandlerFunc { return h.handleDeleteTorrents },
			body:     url.Values{"hashes": {upper}, "deleteFiles": {"false"}},
		},
	}

	for _, tt := range tests {
		t.Run(tt.endpoint, func(t *testing.T) {
			t.Parallel()
			r := newProxyRigWorker(t, false)
			files := filesmanager.NewService(r.db)
			r.handler.syncManager.SetFilesManager(files)
			require.NoError(t, files.CacheFiles(t.Context(), r.instanceID, proxyHashA, qbittorrent.CachedFilesWrite{Files: qbt.TorrentFiles{{Name: "Show.S01E01.mkv", Size: 1}}}))
			cached, err := files.GetCachedFiles(t.Context(), r.instanceID, proxyHashA)
			require.NoError(t, err)
			require.NotNil(t, cached, "the file list must be cached before the proxied call")

			r.post(tt.handle(r.handler), tt.endpoint, tt.body.Encode())

			cached, err = files.GetCachedFiles(t.Context(), r.instanceID, proxyHashA)
			require.NoError(t, err)
			require.Nil(t, cached, "a proxied %s with an uppercase hash must clear the cached file list", tt.endpoint)
		})
	}
}
