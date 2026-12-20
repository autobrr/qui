// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func TestAddTorrentFromURLErrorHidesTheURL(t *testing.T) {
	const key = "fedcba9876543210fedcba9876543210"
	stub := qbtstub.New(t, t.TempDir())
	stub.Reject = http.StatusBadRequest
	client, err := NewClientWithTimeout(1, stub.URL, "", "", "", nil, nil, false, time.Second, time.Second)
	require.NoError(t, err)
	t.Cleanup(client.optimisticUpdates.Close)
	sm := NewSyncManager(&ClientPool{clients: map[int]*Client{1: client}}, nil)

	for _, url := range []string{
		"https://tracker.example.invalid/download.php?id=1&passkey=" + key,
		"magnet:?xt=urn:btih:c12fe1c06bba254a9dc9f519b335aa7c1367a88a&tr=https%3A%2F%2Ftracker.example.invalid%2F" + key + "%2Fannounce",
	} {
		_, err := sm.AddTorrentFromURL(t.Context(), 1, url, nil)
		require.Error(t, err, url)
		assert.NotContains(t, err.Error(), key, url)
		require.ErrorIs(t, err, qbt.ErrUnexpectedStatus, url)
		require.ErrorContains(t, err, "failed to add torrent(s) from 1 URL(s): ", url)
	}
}

func TestAddTorrentFromURLReportsAFailureThatQBittorrentCounts(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/app/webapiVersion":
			_, _ = w.Write([]byte("2.15.1"))
		case "/api/v2/torrents/add":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"success_count":0,"failure_count":1,"pending_count":0,"added_torrent_ids":[]}`))
		default:
			_, _ = w.Write([]byte("Ok."))
		}
	}))
	t.Cleanup(server.Close)
	client, err := NewClientWithTimeout(1, server.URL, "", "", "", nil, nil, false, time.Second, time.Second)
	require.NoError(t, err)
	t.Cleanup(client.optimisticUpdates.Close)
	sm := NewSyncManager(&ClientPool{clients: map[int]*Client{1: client}}, nil)

	_, err = sm.AddTorrentFromURL(t.Context(), 1, "https://tracker.example.invalid/download.php?id=1", nil)

	require.ErrorIs(t, err, qbt.ErrTorrentAddFailed)
	require.EqualError(t, err, "qBittorrent rejected torrent URL")
}
