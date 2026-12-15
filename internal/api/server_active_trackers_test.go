// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func TestActiveTrackersLeavesAmbiguousURLEmpty(t *testing.T) {
	trackers := `"https://one.example.invalid/first":["` + listHashTV1 + `"],"https://one.example.invalid/second":["` + listHashTV2 + `"],` +
		`"https://two.example.invalid/only":["` + listHashTV1 + `"]`
	client := serveQBittorrent(t, listResponses("2.16.0", "", trackers), &qbitWrites{})
	rig, path, _ := creatorTestRig(t, client.URL, false)
	key := rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite})

	code, body := rig.send(t, http.MethodGet, strings.TrimSuffix(path, "torrent-creator")+"trackers", key, nil)
	require.Equal(t, http.StatusOK, code, body)
	require.JSONEq(t, `{"one.example.invalid":"","two.example.invalid":"https://two.example.invalid/only"}`, body)

	code, body = rig.send(t, http.MethodGet, strings.TrimSuffix(path, "torrent-creator")+"trackers/urls", key, nil)
	require.Equal(t, http.StatusOK, code, body)
	require.JSONEq(t, `{"one.example.invalid":["https://one.example.invalid/first","https://one.example.invalid/second"],"two.example.invalid":["https://two.example.invalid/only"]}`, body)
}

func TestActiveTrackersRefreshWaitsForSync(t *testing.T) {
	const oldURL, newURL = "https://one.example.invalid/first", "https://one.example.invalid/second"
	var current atomic.Pointer[string]
	var failed atomic.Bool
	setURL := func(announce string) {
		body := listResponses("2.16.0", "", `"`+announce+`":["`+listHashTV1+`"]`)["/api/v2/sync/maindata"]
		current.Store(&body)
	}
	setURL(oldURL)
	responses := listResponses("2.16.0", "", "")
	client := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v2/sync/maindata" {
			_, _ = io.WriteString(w, responses[r.URL.Path])
			return
		}
		if failed.Load() {
			http.Error(w, "offline", http.StatusBadRequest)
			return
		}
		_, _ = io.WriteString(w, *current.Load())
	}))
	t.Cleanup(client.Close)
	rig, path, _ := creatorTestRig(t, client.URL, false)
	key := rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite})
	trackers := strings.TrimSuffix(path, "torrent-creator") + "trackers"

	code, body := rig.send(t, http.MethodGet, trackers, key, nil)
	require.Equal(t, http.StatusOK, code, body)
	require.JSONEq(t, `{"one.example.invalid":"`+oldURL+`"}`, body)

	setURL(newURL)

	code, body = rig.send(t, http.MethodGet, trackers+"/urls?refresh=true", key, nil)
	require.Equal(t, http.StatusOK, code, body)
	require.JSONEq(t, `{"one.example.invalid":["`+newURL+`"]}`, body)

	failed.Store(true)

	code, body = rig.send(t, http.MethodGet, trackers+"/urls?refresh=true", key, nil)
	require.Equal(t, http.StatusInternalServerError, code, body)
}
