// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"io"
	"net/http"
	"testing"
	"testing/synctest"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/testutil"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func TestQuietStreamKeepsOrphanScanReady(t *testing.T) {
	stub := qbtstub.New(t, "")
	client, err := qbittorrent.NewClientWithTimeout(1, stub.URL, "", "", "test", nil, nil, false, time.Second, time.Second)
	require.NoError(t, err)
	synctest.Test(t, func(t *testing.T) {
		client.HTTPClient().Transport = testutil.ServeInProcess(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/api/v2/app/webapiVersion" {
				t.Errorf("unexpected path %s", r.URL.Path)
				http.NotFound(w, r)
				return
			}
			_, _ = io.WriteString(w, "2.11.4")
		}))
		qbtstub.ServeQuietStream(client.HTTPClient(), `{"rid":1,"full_update":true,"tags":["stream"]}`)
		defer client.SyncOwner().Close()
		require.NoError(t, client.StartSyncManager(t.Context()))
		time.Sleep(MaxSyncAge + time.Second)
		require.Greater(t, time.Since(client.GetLastSyncUpdate()), MaxSyncAge)
		require.NoError(t, checkReadinessGates(client))
		client.SyncOwner().Close()
		require.ErrorContains(t, checkReadinessGates(client), "sync data stale")
	})
}
