// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package sse

import (
	"net/http"
	"testing"
	"testing/synctest"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

const (
	audienceTestPasskey = "made-up-key"
	audienceTestTracker = "https://tracker.example.invalid/" + audienceTestPasskey + "/announce"
	audienceTestOrigin  = "https://tracker.example.invalid"
	audienceTestHash    = "dddd4444dddd4444dddd4444dddd4444dddd4444"
)

func audienceTestResponse(upSpeed int64) *qbittorrent.TorrentResponse {
	return &qbittorrent.TorrentResponse{
		Torrents: []qbittorrent.TorrentView{{Torrent: &qbt.Torrent{
			Hash: audienceTestHash, Name: "Show.S01", State: qbt.TorrentStateUploading, UpSpeed: upSpeed,
			Tracker: audienceTestTracker, MagnetURI: "magnet:?xt=urn:btih:" + audienceTestHash + "&tr=" + audienceTestTracker,
			Trackers: []qbt.TorrentTracker{{Url: audienceTestTracker, Message: "key " + audienceTestPasskey + " unknown"}},
		}}},
		Total: 1,
	}
}

type audienceReader struct {
	name   string
	key    *models.APIKey
	stream string
	hidden bool
	local  int
	open   *changeStream
}

func (r *audienceReader) requireValues(t *testing.T, data, streamKey string) {
	t.Helper()
	payload := decodeStreamPayloadData(t, data)
	require.Equal(t, streamKey, payload.Meta.StreamKey, r.name)
	require.NotNil(t, payload.Data, r.name)
	require.Equal(t, r.local, payload.Data.ActiveTaskCount, r.name)
	require.Len(t, payload.Data.Torrents, 1, r.name)
	if r.hidden {
		require.NotContains(t, data, audienceTestPasskey, r.name)
		require.Contains(t, data, `"tracker":"`+audienceTestOrigin+`"`, r.name)
		require.Contains(t, data, `"trackers":[{"url":"`+audienceTestOrigin+`"`, r.name)
		return
	}
	require.Contains(t, data, `"tracker":"`+audienceTestTracker+`"`, r.name)
	require.Contains(t, data, `"trackers":[{"url":"`+audienceTestTracker+`"`, r.name)
}

func (r *audienceReader) nextFrame(t *testing.T, event, streamKey string) string {
	t.Helper()
	deadline := time.After(time.Second)
	for {
		select {
		case ev := <-r.open.events:
			if ev.event == event && decodeStreamPayloadData(t, ev.data).Meta.StreamKey == streamKey {
				return ev.data
			}
		case err := <-r.open.errc:
			t.Fatalf("%s: stream closed: %v", r.name, err)
		case <-deadline:
			t.Fatalf("%s: no %s frame for %s", r.name, event, streamKey)
		}
	}
}

func TestStreamGivesEachReaderTheValuesOfItsAudience(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		provider := &fakeSyncProvider{torrentsResponse: audienceTestResponse(1), activeLocalTasks: 2}
		manager := newIdleTestManager(t, provider)
		readers := []*audienceReader{
			{name: "a key with Torrents: read", key: &models.APIKey{ID: 8, Permissions: []models.Permission{{Area: models.AreaTorrents, Level: models.LevelRead}}}, stream: "read-main", hidden: true},
			{name: "a key with Torrents: write", key: &models.APIKey{ID: 9, Permissions: []models.Permission{{Area: models.AreaTorrents, Level: models.LevelWrite}}}, stream: "write-main"},
			{name: "a browser session", stream: "session-main", local: 2},
		}

		for _, r := range readers {
			r.open = openChangeStreamAs(t, manager, r.key, streamPayload(1, r.stream))
			r.requireValues(t, r.nextFrame(t, streamEventInit, r.stream), r.stream)
		}

		for _, r := range readers {
			details := r.stream + "-details"
			require.Equal(t, http.StatusNoContent, r.open.change(t, map[string]any{
				"connectionId": r.open.connectionID,
				"add":          []map[string]any{detailsStream(1, details, audienceTestHash)},
			}))
			r.requireValues(t, r.nextFrame(t, streamEventInit, details), details)
		}

		provider.mu.Lock()
		provider.torrentsResponse = audienceTestResponse(2)
		provider.mu.Unlock()
		manager.HandleSyncUpdate(1, qbt.SyncUpdate{})
		for _, r := range readers {
			r.requireValues(t, r.nextFrame(t, streamEventDelta, r.stream), r.stream)
		}

		for _, r := range readers {
			r.open.close()
		}
		synctest.Wait()
		for _, r := range readers {
			r.open = openChangeStreamAs(t, manager, r.key, streamPayload(1, r.stream))
			r.requireValues(t, r.nextFrame(t, streamEventInit, r.stream), r.stream)
		}
	})
}
