// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	ssewire "github.com/tmaxmax/go-sse"

	"github.com/autobrr/qui/internal/api/sse"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

func TestTorrentCreatorCountsRespectAPIKeyVisibility(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "feature.mkv")
	require.NoError(t, os.WriteFile(source, []byte("feature"), 0o600))
	started, release := make(chan struct{}), make(chan struct{})
	unblock := sync.OnceFunc(func() { close(release) })
	markStarted := sync.OnceFunc(func() { close(started) })
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/webapiVersion":
			_, _ = io.WriteString(w, "2.16.0")
		case "/api/v2/app/version":
			_, _ = io.WriteString(w, "v5.2.0")
		case "/api/v2/sync/maindata":
			rid, _ := strconv.Atoi(r.URL.Query().Get("rid"))
			_, _ = fmt.Fprintf(w, `{"rid":%d,"full_update":%t,"server_state":{"dl_info_speed":%d}}`, rid+1, rid == 0, rid)
		case "/api/v2/torrentcreator/status":
			_, _ = io.WriteString(w, `[{"taskID":"remote","status":"Running"}]`)
		case "/api/v2/torrents/add":
			markStarted()
			<-release
			_, _ = io.WriteString(w, "Ok.")
		default:
			_, _ = io.WriteString(w, `{}`)
		}
	}))
	t.Cleanup(upstream.Close)
	rig := newPermissionRig(t, func(deps *Dependencies) {
		pool, err := qbittorrent.NewClientPool(deps.InstanceStore, deps.ClientPool.GetErrorStore(), 30*time.Second)
		require.NoError(t, err)
		t.Cleanup(func() { require.NoError(t, pool.Close()) })
		deps.ClientPool = pool
		deps.SyncManager = qbittorrent.NewSyncManager(pool, deps.TrackerCustomizationStore)
	})
	t.Cleanup(unblock)
	instance := creatorAddInstance(t, rig, "selected", upstream.URL, true)
	path := fmt.Sprintf("/api/instances/%d", instance.ID)
	browser := rig.sessionCookie(t)
	key := newUsedAPIKey(t, rig.authDB, "scoped", []models.Permission{
		{Area: models.AreaTorrents, Level: models.LevelWrite},
		{Area: models.AreaNotifications, Level: models.LevelWrite},
	}, []int{instance.ID})

	body, err := json.Marshal(qbittorrent.CreatorParams{
		SourcePath: source, StartSeeding: new(true),
	})
	require.NoError(t, err)
	status, raw := rig.sendBody(t, http.MethodPost, path+"/torrent-creator", "", browser, string(body))
	require.Equal(t, http.StatusCreated, status, raw)
	select {
	case <-started:
	case <-time.After(10 * time.Second):
		t.Fatal("local job did not reach the add gate")
	}

	streamPath := "/api/stream?streams=" + url.QueryEscape(fmt.Sprintf(`[{"key":"list","instanceId":%d}]`, instance.ID))
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	viewers := []struct {
		key    string
		cookie *http.Cookie
		count  int
		body   io.ReadCloser
	}{{cookie: browser, count: 2}, {key: key, count: 1}}
	for i := range viewers {
		viewer := &viewers[i]
		status, raw := rig.send(t, http.MethodGet, path+"/torrent-creator/count", viewer.key, viewer.cookie)
		require.Equal(t, http.StatusOK, status, raw)
		require.JSONEq(t, fmt.Sprintf(`{"count":%d}`, viewer.count), raw)

		status, raw = rig.send(t, http.MethodGet, path+"/torrents", viewer.key, viewer.cookie)
		require.Equal(t, http.StatusOK, status, raw)
		var list qbittorrent.TorrentResponse
		require.NoError(t, json.Unmarshal([]byte(raw), &list))
		assert.Equal(t, viewer.count, list.ActiveTaskCount, "list count")

		req, err := http.NewRequestWithContext(ctx, http.MethodGet, rig.url+streamPath, nil)
		require.NoError(t, err)
		req.Header.Set("Accept", "text/event-stream")
		if viewer.cookie != nil {
			req.AddCookie(viewer.cookie)
		} else {
			req.Header.Set("X-API-Key", viewer.key)
		}
		resp, err := http.DefaultClient.Do(req)
		require.NoError(t, err)
		t.Cleanup(func() { _ = resp.Body.Close() })
		require.Equal(t, http.StatusOK, resp.StatusCode)
		viewer.body = resp.Body
	}

	var sharedMajor uint64
	for _, viewer := range viewers {
		nextEvent := "init"
		for event, err := range ssewire.Read(viewer.body, nil) {
			require.NoError(t, err)
			if event.Type != nextEvent {
				continue
			}
			var payload sse.StreamPayload
			require.NoError(t, json.Unmarshal([]byte(event.Data), &payload))
			require.NotNil(t, payload.Data)
			require.NotNil(t, payload.Version)
			if sharedMajor == 0 {
				sharedMajor = payload.Version.Major
			}
			assert.Equal(t, sharedMajor, payload.Version.Major, "equivalent views share a row baseline")
			assert.Equal(t, viewer.count, payload.Data.ActiveTaskCount, "%s count", event.Type)
			if nextEvent == "delta" {
				nextEvent = ""
				break
			}
			nextEvent = "delta"
		}
		require.Empty(t, nextEvent, "missing stream frame")
	}
}
