// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"net/http"
	"testing"

	"github.com/Masterminds/semver/v3"
	"github.com/stretchr/testify/require"
)

func TestActiveTaskCountCountsRunningAndQueuedTorrentCreations(t *testing.T) {
	t.Parallel()
	client := &Client{
		api: newInProcessQbtClient(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/api/v2/app/webapiVersion":
				_, _ = w.Write([]byte("2.11.2"))
			case "/api/v2/torrentcreator/status":
				_, _ = w.Write([]byte(`[{"taskID":"a","status":"Running"},{"taskID":"b","status":"Queued"},{"taskID":"c","status":"Finished"}]`))
			default:
				http.NotFound(w, r)
			}
		})),
	}
	client.setVersion(semver.MustParse("2.11.2"))

	require.Equal(t, 2, client.GetActiveTaskCount(t.Context()))
}
