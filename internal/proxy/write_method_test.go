// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package proxy

import (
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

var checkedWrites = []string{
	"torrents/delete",
	"torrents/setLocation",
	"torrents/setSavePath",
	"torrents/setDownloadPath",
	"torrents/setCategory",
	"torrents/setAutoManagement",
	"torrents/rename",
	"torrents/renameFile",
	"torrents/renameFolder",
	"torrents/filePrio",
	"torrents/removeCategories",
	"torrents/editCategory",
	"torrents/add",
	"torrents/reannounce",
	"app/setPreferences",
}

func TestProxyAnswersACheckedWriteSentWithoutPOSTWith405(t *testing.T) {
	t.Parallel()
	stub := qbtstub.New(t, t.TempDir())
	rig := newNoterRig(t, stub.URL)

	for _, endpoint := range checkedWrites {
		for _, path := range append([]string{endpoint}, slices.Collect(maps.Values(encodedForms(endpoint)))...) {
			for _, method := range []string{http.MethodGet, http.MethodPut} {
				rec := rig.send(t, method, path+"?hashes=all&deleteFiles=true", "hashes=all&deleteFiles=true")

				require.Equal(t, http.StatusMethodNotAllowed, rec.Code, "%s %s", method, path)
				require.Equal(t, http.MethodPost, rec.Header().Get("Allow"), "%s %s", method, path)
			}
		}
		require.Zero(t, stub.Calls(endpoint), "qBittorrent gets no %s", endpoint)
	}
	require.Zero(t, stub.Requests(), "qui opens no qBittorrent client for a refused write")
}

func TestProxyAnswers405ToAWriteSentWithoutPOSTWhenQBittorrentIsDown(t *testing.T) {
	t.Parallel()
	down := httptest.NewServer(http.NotFoundHandler())
	down.Close()
	rig := newNoterRig(t, down.URL)

	for _, endpoint := range checkedWrites {
		rec := rig.send(t, http.MethodGet, endpoint, "")

		require.Equal(t, http.StatusMethodNotAllowed, rec.Code, endpoint)
	}
}

func TestProxyStillTakesACheckedWriteSentAsPOST(t *testing.T) {
	t.Parallel()
	stub := qbtstub.New(t, t.TempDir())
	rig := newNoterRig(t, stub.URL)

	for _, endpoint := range checkedWrites {
		rec := rig.send(t, http.MethodPost, endpoint, "hashes="+proxyHashA)

		require.NotEqual(t, http.StatusMethodNotAllowed, rec.Code, endpoint)
	}
}
