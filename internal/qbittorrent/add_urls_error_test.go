// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func TestAddTorrentFromURLsErrorHidesEachURL(t *testing.T) {
	const key = "fedcba9876543210fedcba9876543210"
	stub := qbtstub.New(t, t.TempDir())
	client, err := NewClientWithTimeout(1, stub.URL, "", "", "", nil, nil, false, time.Second, time.Second)
	require.NoError(t, err)
	t.Cleanup(client.optimisticUpdates.Close)
	sm := NewSyncManager(&ClientPool{clients: map[int]*Client{1: client}}, nil)

	for _, url := range []string{
		"https://tracker.example.invalid/download.php?id=1&passkey=" + key,
		"magnet:?xt=urn:btih:c12fe1c06bba254a9dc9f519b335aa7c1367a88a&tr=https%3A%2F%2Ftracker.example.invalid%2F" + key + "%2Fannounce",
	} {
		_, err := sm.AddTorrentFromURLs(t.Context(), 1, []string{url}, nil)
		require.Error(t, err, url)
		assert.NotContains(t, err.Error(), key, url)
		require.ErrorIs(t, err, qbt.ErrUnexpectedStatus, url)
	}

	_, err = sm.AddTorrentFromURLs(t.Context(), 1, []string{
		"https://tracker.example.invalid/download.php",
		"https://tracker.example.invalid/download.php?id=1&passkey=" + key,
	}, nil)
	require.Error(t, err)
	assert.NotContains(t, err.Error(), key)
}
