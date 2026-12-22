// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/autobrr/go-cache/ttlcache"
	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	quiqbt "github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/qbittorrent/syncowner"
	"github.com/autobrr/qui/internal/testutil"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestGetTorrentField_TagBaselineAcceptsFrontendMixedSelectionPayload(t *testing.T) {
	t.Parallel()

	instanceStore, syncManager, instanceIDs := createTorrentFieldTestHarness(t, map[string][]qbt.Torrent{
		"alpha": {
			{Name: "Alpha", Hash: "aaa0000000000000000000000000000000000000", Tags: "movies"},
		},
		"beta": {
			{Name: "Beta", Hash: "bbb0000000000000000000000000000000000000", Tags: "hdr"},
		},
	})

	handler := NewTorrentsHandler(syncManager, nil, instanceStore, nil)
	req := newTorrentFieldRequest(t, allInstancesID, map[string]any{
		"field":       "tags",
		"hashes":      []string{"aaa0000000000000000000000000000000000000", "bbb0000000000000000000000000000000000000"},
		"targets":     []map[string]any{{"instanceId": instanceIDs["alpha"], "hash": "aaa0000000000000000000000000000000000000"}, {"instanceId": instanceIDs["beta"], "hash": "bbb0000000000000000000000000000000000000"}},
		"instanceIds": []int{instanceIDs["alpha"], instanceIDs["beta"]},
	})

	rec := httptest.NewRecorder()
	handler.GetTorrentField(rec, req)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var response quiqbt.TorrentFieldResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &response))
	require.ElementsMatch(t, []string{"movies", "hdr"}, response.Values)
}

func TestGetTorrentField_TagBaselineHandlesDuplicateCrossInstanceHashesWithoutTargets(t *testing.T) {
	t.Parallel()

	instanceStore, syncManager, instanceIDs := createTorrentFieldTestHarness(t, map[string][]qbt.Torrent{
		"alpha": {
			{Name: "Alpha", Hash: "5ba7ed0000000000000000000000000000000000", Tags: "movies"},
		},
		"beta": {
			{Name: "Beta", Hash: "5ba7ed0000000000000000000000000000000000", Tags: "hdr"},
		},
	})

	handler := NewTorrentsHandler(syncManager, nil, instanceStore, nil)
	req := newTorrentFieldRequest(t, allInstancesID, map[string]any{
		"field":       "tags",
		"hashes":      []string{"5ba7ed0000000000000000000000000000000000"},
		"instanceIds": []int{instanceIDs["alpha"], instanceIDs["beta"]},
	})

	rec := httptest.NewRecorder()
	handler.GetTorrentField(rec, req)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var response quiqbt.TorrentFieldResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &response))
	require.ElementsMatch(t, []string{"movies", "hdr"}, response.Values)
}

func TestGetTorrentField_MagnetURIReturnsSelectedLinks(t *testing.T) {
	t.Parallel()

	instanceStore, syncManager, instanceIDs := createTorrentFieldTestHarness(t, map[string][]qbt.Torrent{
		"alpha": {
			{Name: "Alpha", Hash: "aaa", MagnetURI: "magnet:?xt=urn:btih:aaa"},
			{Name: "Beta", Hash: "bbb"},
			{Name: "Gamma", Hash: "ccc", MagnetURI: "magnet:?xt=urn:btih:ccc"},
		},
	})

	handler := NewTorrentsHandler(syncManager, nil, instanceStore, nil)
	req := newTorrentFieldRequest(t, instanceIDs["alpha"], map[string]any{
		"field": "magnet_uri",
		"sort":  "name",
		"order": "asc",
	})

	rec := httptest.NewRecorder()
	handler.GetTorrentField(rec, req)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var response quiqbt.TorrentFieldResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &response))
	require.Equal(t, []string{
		"magnet:?xt=urn:btih:aaa",
		"magnet:?xt=urn:btih:ccc",
	}, response.Values)
}

func TestGetTorrentField_FullPathReturnsContentPath(t *testing.T) {
	t.Parallel()

	instanceStore, syncManager, instanceIDs := createTorrentFieldTestHarness(t, map[string][]qbt.Torrent{
		"alpha": {
			{Name: "Renamed Show", Hash: "aaa0000000000000000000000000000000000000", SavePath: "/data/tv", ContentPath: "/data/tv/Show.S01.1080p.WEB-GRP"},
			{Name: "Pending", Hash: "bbb0000000000000000000000000000000000000", SavePath: "/data/tv"},
		},
	})
	handler := NewTorrentsHandler(syncManager, nil, instanceStore, nil)

	for name, body := range map[string]map[string]any{
		"select all":      {"field": "full_path", "sort": "name", "order": "asc"},
		"explicit hashes": {"field": "full_path", "hashes": []string{"aaa0000000000000000000000000000000000000", "bbb0000000000000000000000000000000000000"}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			rec := httptest.NewRecorder()
			handler.GetTorrentField(rec, newTorrentFieldRequest(t, instanceIDs["alpha"], body))

			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

			var response quiqbt.TorrentFieldResponse
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &response))
			require.Equal(t, []string{"/data/tv/Show.S01.1080p.WEB-GRP"}, response.Values)
		})
	}
}

func TestGetTorrentField_MagnetURIExplicitHashes(t *testing.T) {
	t.Parallel()

	instanceStore, syncManager, instanceIDs := createTorrentFieldTestHarness(t, map[string][]qbt.Torrent{
		"alpha": {
			{Name: "Alpha", Hash: "aaa0000000000000000000000000000000000000", MagnetURI: "magnet:?xt=urn:btih:aaa0000000000000000000000000000000000000"},
			{Name: "Beta", Hash: "bbb0000000000000000000000000000000000000", MagnetURI: "magnet:?xt=urn:btih:bbb0000000000000000000000000000000000000"},
			{Name: "Gamma", Hash: "ccc0000000000000000000000000000000000000", MagnetURI: "magnet:?xt=urn:btih:ccc0000000000000000000000000000000000000"},
		},
	})

	handler := NewTorrentsHandler(syncManager, nil, instanceStore, nil)
	req := newTorrentFieldRequest(t, instanceIDs["alpha"], map[string]any{
		"field":  "magnet_uri",
		"hashes": []string{"aaa0000000000000000000000000000000000000", "ccc0000000000000000000000000000000000000"},
	})

	rec := httptest.NewRecorder()
	handler.GetTorrentField(rec, req)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var response quiqbt.TorrentFieldResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &response))
	require.ElementsMatch(t, []string{
		"magnet:?xt=urn:btih:aaa0000000000000000000000000000000000000",
		"magnet:?xt=urn:btih:ccc0000000000000000000000000000000000000",
	}, response.Values)
}

func TestGetTorrentField_MagnetURICrossInstanceFilterScope(t *testing.T) {
	t.Parallel()

	instanceStore, syncManager, instanceIDs := createTorrentFieldTestHarness(t, map[string][]qbt.Torrent{
		"alpha": {
			{Name: "Alpha", Hash: "aaa", MagnetURI: "magnet:?xt=urn:btih:aaa"},
		},
		"beta": {
			{Name: "Beta", Hash: "bbb", MagnetURI: "magnet:?xt=urn:btih:bbb"},
			{Name: "Gamma", Hash: "ccc"},
		},
	})

	handler := NewTorrentsHandler(syncManager, nil, instanceStore, nil)
	req := newTorrentFieldRequest(t, allInstancesID, map[string]any{
		"field":       "magnet_uri",
		"instanceIds": []int{instanceIDs["alpha"], instanceIDs["beta"]},
	})

	rec := httptest.NewRecorder()
	handler.GetTorrentField(rec, req)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var response quiqbt.TorrentFieldResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &response))
	require.ElementsMatch(t, []string{
		"magnet:?xt=urn:btih:aaa",
		"magnet:?xt=urn:btih:bbb",
	}, response.Values)
}

func TestGetTorrentField_CrossInstancePartialResultsRejected(t *testing.T) {
	t.Parallel()

	instanceStore, syncManager, instanceIDs := createTorrentFieldTestHarness(t, map[string][]qbt.Torrent{
		"alpha": {
			{Name: "Alpha", Hash: "aaa", MagnetURI: "magnet:?xt=urn:btih:aaa"},
		},
	})

	broken, err := instanceStore.Create(context.Background(), "beta", "http://127.0.0.1:1", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)

	handler := NewTorrentsHandler(syncManager, nil, instanceStore, nil)
	req := newTorrentFieldRequest(t, allInstancesID, map[string]any{
		"field":       "magnet_uri",
		"instanceIds": []int{instanceIDs["alpha"], broken.ID},
	})

	rec := httptest.NewRecorder()
	handler.GetTorrentField(rec, req)

	require.Equal(t, http.StatusServiceUnavailable, rec.Code, rec.Body.String())
}

func TestGetTorrentField_SingleInstanceFormatsLikeUnified(t *testing.T) {
	t.Parallel()

	instanceStore, syncManager, instanceIDs := createTorrentFieldTestHarness(t, map[string][]qbt.Torrent{
		"alpha": {
			{Name: "  Alpha  ", Hash: "aaa0000000000000000000000000000000000000", InfohashV1: "aaa0000000000000000000000000000000000000", AddedOn: 2},
			{Name: "Hybrid", Hash: "ddd0000000000000000000000000000000000000", InfohashV1: "eee0000000000000000000000000000000000000", AddedOn: 1},
		},
	})

	handler := NewTorrentsHandler(syncManager, nil, instanceStore, nil)
	for field, want := range map[string][]string{
		"hash": {"AAA0000000000000000000000000000000000000"},
		"name": {"Alpha"},
	} {
		req := newTorrentFieldRequest(t, instanceIDs["alpha"], map[string]any{
			"field":         field,
			"excludeHashes": []string{"EEE0000000000000000000000000000000000000"},
		})

		rec := httptest.NewRecorder()
		handler.GetTorrentField(rec, req)

		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

		var response quiqbt.TorrentFieldResponse
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &response))
		require.Equal(t, want, response.Values, field)
	}
}

func TestListCrossInstanceTorrentsSyncsInstanceWithDataInBackground(t *testing.T) {
	h := newUnifiedPollHarness(t)
	h.makeWarmDataStale(t)
	release := h.warm.hold(t)

	start := time.Now()
	response, rec := h.list(t, h.warmID)
	require.Less(t, time.Since(start), 30*time.Second, "the poll waited for the sync")
	require.Empty(t, rec.Header().Get("X-Data-Source"))
	require.False(t, response.PartialResults)
	require.Len(t, response.CrossInstanceTorrents, 1)
	require.Equal(t, "Alpha", response.CrossInstanceTorrents[0].Name)

	release()
	h.warm.syncFromTest(t)
	require.Contains(t, h.warm.requestsFromTest(), false, "the poll started no background sync")
}

func TestListCrossInstanceTorrentsDoesNotWaitForInstanceWithoutData(t *testing.T) {
	h := newUnifiedPollHarness(t)
	h.makeWarmDataStale(t)
	h.cold.hold(t)

	start := time.Now()
	response, _ := h.list(t, h.warmID, h.coldID)
	require.Less(t, time.Since(start), 30*time.Second, "the poll waited for the first sync of the instance without data")
	require.True(t, response.PartialResults, "a view without the rows of one instance must not read as complete")
	require.Len(t, response.CrossInstanceTorrents, 1)
	require.Equal(t, h.warmID, response.CrossInstanceTorrents[0].InstanceID)

	select {
	case <-h.cold.requested:
	case <-time.After(10 * time.Second):
		t.Fatal("the poll started no sync on the instance without data")
	}
}

func TestCrossInstanceStreamReadStartsNoSync(t *testing.T) {
	h := newUnifiedPollHarness(t)
	h.makeWarmDataStale(t)

	response, err := h.syncManager.ListTorrents(t.Context(), quiqbt.TorrentListView{Unified: true, InstanceIDs: []int{h.warmID}, CacheOnly: true})
	require.NoError(t, err)
	require.Len(t, response.CrossInstanceTorrents, 1)

	h.warm.syncFromTest(t)
	require.Equal(t, []bool{true}, h.warm.requestsFromTest(), "the stream read started a sync")
}

func TestSelectionCountRefreshesScopedInstancesTogether(t *testing.T) {
	h := newUnifiedPollHarness(t)
	h.makeWarmDataStale(t)
	release := h.warm.hold(t)
	defer release()
	req := newTorrentFieldRequest(t, allInstancesID, map[string]any{
		"field": "count", "selectAll": true, "instanceIds": []int{h.warmID, h.coldID},
	})
	rec := httptest.NewRecorder()
	done := make(chan struct{})
	go func() {
		defer close(done)
		h.handler.GetTorrentField(rec, req)
	}()
	select {
	case <-done:
		t.Fatalf("the second instance waited for the first: %s", rec.Body.String())
	case <-h.cold.requested:
		release()
	}
	<-done
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Len(t, h.warm.requestsFromTest(), 1)
	require.Len(t, h.cold.requestsFromTest(), 1)
}

func TestSelectionCountWaitsForExpiredDataAndStopsOnCancellation(t *testing.T) {
	h := newUnifiedPollHarness(t)
	h.makeWarmDataStale(t)
	release := h.warm.hold(t)
	defer release()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	req := newTorrentFieldRequestWithContext(ctx, t, h.warmID, map[string]any{"field": "count", "selectAll": true})
	rec := httptest.NewRecorder()
	done := make(chan struct{})
	go func() {
		defer close(done)
		h.handler.GetTorrentField(rec, req)
	}()
	select {
	case <-done:
		t.Fatalf("count used expired data: %s", rec.Body.String())
	case <-h.warm.requested:
		cancel()
	}
	<-done
	require.Equal(t, http.StatusInternalServerError, rec.Code, rec.Body.String())
	require.Empty(t, h.cold.requestsFromTest())
}

func TestSelectionCountStopsWaitingForAStuckSync(t *testing.T) {
	stub := newMaindataStub(t, nil)
	pool, err := quiqbt.NewClientPool(nil, nil, time.Minute)
	require.NoError(t, err)
	t.Cleanup(func() { _ = pool.Close() })
	testutil.SetUnexportedField(t, pool, "clients", map[int]*quiqbt.Client{1: stub.client})
	handler := NewTorrentsHandler(quiqbt.NewSyncManager(pool, nil), nil, nil, nil)

	synctest.Test(t, func(t *testing.T) {
		defer stub.client.SyncOwner().Close()
		release := stub.hold(t)
		defer release()

		req := newTorrentFieldRequest(t, 1, map[string]any{"field": "count", "selectAll": true})
		start := time.Now()
		rec := httptest.NewRecorder()
		done := make(chan struct{})
		go func() {
			defer close(done)
			handler.GetTorrentField(rec, req)
		}()
		select {
		case <-done:
		case <-time.After(time.Minute):
			t.Fatal("the count still waited for the stuck sync after a minute")
		}
		require.Equal(t, 10*time.Second, time.Since(start), "how long the count waited for the stuck sync")
		require.Equal(t, http.StatusInternalServerError, rec.Code, rec.Body.String())
	})
}

func TestGetTorrentFieldExcludeHashLimit(t *testing.T) {
	t.Parallel()

	instanceStore, syncManager, instanceIDs := createTorrentFieldTestHarness(t, map[string][]qbt.Torrent{
		"alpha": {
			{Name: "Alpha", Hash: "aaa0000000000000000000000000000000000000"},
			{Name: "Beta", Hash: "bbb0000000000000000000000000000000000000"},
		},
	})
	handler := NewTorrentsHandler(syncManager, nil, instanceStore, nil)

	tests := []struct {
		name     string
		field    string
		excludes int
		wantCode int
		wantBody string
	}{
		{name: "a field read takes 512", field: "name", excludes: 512, wantCode: http.StatusOK, wantBody: `{"values":["Alpha"],"total":1}`},
		{name: "a field read rejects 513", field: "name", excludes: 513, wantCode: http.StatusBadRequest, wantBody: `{"error":"Too many exclude hashes provided (maximum 512)"}`},
		{name: "a count takes 513", field: "count", excludes: 513, wantCode: http.StatusOK, wantBody: `{"values":[],"total":1}`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			excludeHashes := []string{"bbb0000000000000000000000000000000000000"}
			for i := 1; len(excludeHashes) < tt.excludes; i++ {
				excludeHashes = append(excludeHashes, fmt.Sprintf("%040x", i))
			}
			rec := httptest.NewRecorder()
			handler.GetTorrentField(rec, newTorrentFieldRequest(t, instanceIDs["alpha"], map[string]any{
				"field": tt.field, "selectAll": true, "excludeHashes": excludeHashes,
			}))
			require.Equal(t, tt.wantCode, rec.Code, rec.Body.String())
			require.JSONEq(t, tt.wantBody, rec.Body.String())
		})
	}
}

func TestGetTorrentFieldCrossInstanceReadSkipsFreshData(t *testing.T) {
	handler, release := createStaleCrossInstanceReadHarness(t)
	defer release()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req := newTorrentFieldRequestWithContext(ctx, t, allInstancesID, map[string]any{
		"field": "magnet_uri",
	})
	rec := httptest.NewRecorder()

	done := make(chan struct{})
	go func() {
		defer close(done)
		handler.GetTorrentField(rec, req)
	}()

	select {
	case <-done:
	case <-time.After(time.Second):
		cancel()
		release()
		select {
		case <-done:
		case <-time.After(time.Second):
		}
		t.Fatal("cross-instance torrent field read joined a stale in-flight sync")
	}

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
}

func createTorrentFieldTestHarness(t *testing.T, torrentsByInstanceName map[string][]qbt.Torrent) (*models.InstanceStore, *quiqbt.SyncManager, map[string]int) {
	t.Helper()

	db := testdb.NewMigratedSQLite(t, "torrents-field")

	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)

	errorStore := models.NewInstanceErrorStore(db)
	clientPool, err := quiqbt.NewClientPool(instanceStore, errorStore, 60*time.Second)
	require.NoError(t, err)
	t.Cleanup(func() {
		_ = clientPool.Close()
	})

	syncManager := quiqbt.NewSyncManager(clientPool, nil)
	instanceIDs := make(map[string]int, len(torrentsByInstanceName))
	clients := make(map[int]*quiqbt.Client, len(torrentsByInstanceName))

	for instanceName, torrents := range torrentsByInstanceName {
		instance, createErr := instanceStore.Create(context.Background(), instanceName, "http://localhost:8080", "user", "pass", nil, nil, false, nil)
		require.NoError(t, createErr)

		instanceIDs[instanceName] = instance.ID
		clients[instance.ID] = newCachedClient(t, torrents)
	}

	testutil.SetUnexportedField(t, clientPool, "clients", clients)

	return instanceStore, syncManager, instanceIDs
}

func createStaleCrossInstanceReadHarness(t *testing.T) (*TorrentsHandler, func()) {
	t.Helper()

	releaseSync := make(chan struct{})
	var releaseSyncOnce sync.Once

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/sync/maindata":
			<-releaseSync
			_, _ = w.Write([]byte(`{"rid":2,"full_update":true,"torrents":{}}`))
		default:
			http.NotFound(w, r)
		}
	}))

	db := testdb.NewMigratedSQLite(t, "torrents-stale-cross-instance")
	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	errorStore := models.NewInstanceErrorStore(db)
	clientPool, err := quiqbt.NewClientPool(instanceStore, errorStore, 60*time.Second)
	require.NoError(t, err)

	instance, err := instanceStore.Create(context.Background(), "alpha", srv.URL, "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)

	client := newStaleCachedClient(t, srv.URL, []qbt.Torrent{
		{Name: "Alpha", Hash: "aaa", MagnetURI: "magnet:?xt=urn:btih:aaa", AddedOn: 1},
	})
	testutil.SetUnexportedField(t, clientPool, "clients", map[int]*quiqbt.Client{instance.ID: client})

	release := func() {
		releaseSyncOnce.Do(func() {
			close(releaseSync)
			srv.Close()
			_ = clientPool.Close()
		})
	}
	t.Cleanup(release)

	return NewTorrentsHandler(quiqbt.NewSyncManager(clientPool, nil), nil, instanceStore, nil), release
}

type unifiedPollHarness struct {
	handler     *TorrentsHandler
	syncManager *quiqbt.SyncManager
	warmID      int
	coldID      int
	warm        *maindataStub
	cold        *maindataStub
}

func newUnifiedPollHarness(t *testing.T) *unifiedPollHarness {
	t.Helper()

	db := testdb.NewMigratedSQLite(t, "torrents-unified-poll")
	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	clientPool, err := quiqbt.NewClientPool(instanceStore, models.NewInstanceErrorStore(db), 60*time.Second)
	require.NoError(t, err)
	t.Cleanup(func() { _ = clientPool.Close() })

	warm, err := instanceStore.Create(t.Context(), "warm", "http://warm.example.invalid", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	cold, err := instanceStore.Create(t.Context(), "cold", "http://cold.example.invalid", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)

	h := &unifiedPollHarness{
		warmID: warm.ID,
		coldID: cold.ID,
		warm:   newMaindataStub(t, []qbt.Torrent{{Name: "Alpha", Hash: "aaa", AddedOn: 1}}),
		cold:   newMaindataStub(t, nil),
	}
	testutil.SetUnexportedField(t, clientPool, "clients", map[int]*quiqbt.Client{warm.ID: h.warm.client, cold.ID: h.cold.client})
	h.syncManager = quiqbt.NewSyncManager(clientPool, nil)
	h.handler = NewTorrentsHandler(h.syncManager, nil, instanceStore, nil)
	return h
}

func (h *unifiedPollHarness) makeWarmDataStale(t *testing.T) {
	t.Helper()
	ageLastSync(t, h.warm.client.SyncOwner(), time.Hour)
}

func (h *unifiedPollHarness) list(t *testing.T, instanceIDs ...int) (quiqbt.TorrentResponse, *httptest.ResponseRecorder) {
	t.Helper()

	ids := make([]string, len(instanceIDs))
	for i, id := range instanceIDs {
		ids[i] = strconv.Itoa(id)
	}
	req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/torrents/cross-instance?instanceIds="+strings.Join(ids, ","), nil)
	rec := httptest.NewRecorder()
	h.handler.ListCrossInstanceTorrents(rec, req)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var response quiqbt.TorrentResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &response))
	return response, rec
}

type syncFromTestKey struct{}

type maindataStub struct {
	client    *quiqbt.Client
	requested chan struct{}
	gate      chan struct{}

	mu       sync.Mutex
	fromTest []bool
}

func newMaindataStub(t *testing.T, torrents []qbt.Torrent) *maindataStub {
	t.Helper()

	torrentMap := make(map[string]qbt.Torrent, len(torrents))
	for _, torrent := range torrents {
		torrentMap[torrent.Hash] = torrent
	}
	body, err := json.Marshal(map[string]any{"rid": 2, "full_update": true, "torrents": torrentMap})
	require.NoError(t, err)

	s := &maindataStub{requested: make(chan struct{}, 16)}
	qbtClient := qbt.NewClient(qbt.Config{Host: "http://qbt.example.invalid", Timeout: 60}).WithHTTPClient(&http.Client{
		Transport: testutil.RoundTripFunc(func(r *http.Request) (*http.Response, error) {
			rec := httptest.NewRecorder()
			if r.URL.Path != "/api/v2/sync/maindata" {
				rec.WriteHeader(http.StatusNotFound)
				return rec.Result(), nil
			}
			s.mu.Lock()
			s.fromTest = append(s.fromTest, r.Context().Value(syncFromTestKey{}) != nil)
			s.mu.Unlock()
			select {
			case s.requested <- struct{}{}:
			default:
			}
			if s.gate != nil {
				<-s.gate
			}
			_, _ = rec.Write(body)
			return rec.Result(), nil
		}),
	})
	syncOpts := qbt.DefaultSyncOptions()
	syncOpts.DynamicSync = true
	syncManager := syncowner.New(qbtClient, syncOpts)
	if torrents != nil {
		require.NoError(t, syncManager.Sync(t.Context()))
		<-s.requested
		s.fromTest = nil
	}

	s.client = &quiqbt.Client{}
	testutil.SetUnexportedField(t, s.client, "api", qbtClient)
	testutil.SetUnexportedField(t, s.client, "isHealthy", true)
	testutil.SetUnexportedField(t, s.client, "syncManager", syncManager)
	testutil.SetUnexportedField(t, s.client, "optimisticUpdates", ttlcache.New[string, *quiqbt.OptimisticTorrentUpdate]())
	return s
}

func (s *maindataStub) hold(t *testing.T) func() {
	t.Helper()
	s.gate = make(chan struct{})
	release := sync.OnceFunc(func() { close(s.gate) })
	t.Cleanup(release)
	return release
}

func (s *maindataStub) syncFromTest(t *testing.T) {
	t.Helper()
	require.NoError(t, s.client.SyncOwner().Sync(context.WithValue(t.Context(), syncFromTestKey{}, true)))
}

func (s *maindataStub) requestsFromTest() []bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.fromTest)
}

func newCachedClient(t *testing.T, torrents []qbt.Torrent) *quiqbt.Client {
	t.Helper()

	qbtClient := qbt.NewClient(qbt.Config{Host: "http://qbt.example.invalid", Timeout: 60}).WithHTTPClient(&http.Client{
		Transport: maindataOnce(t, torrents, nil),
	})
	syncManager := syncowner.New(qbtClient, qbt.SyncOptions{DynamicSync: false})
	require.NoError(t, syncManager.Sync(t.Context()))

	client := &quiqbt.Client{}
	testutil.SetUnexportedField(t, client, "isHealthy", true)
	testutil.SetUnexportedField(t, client, "lastHealthCheck", time.Now())
	testutil.SetUnexportedField(t, client, "syncManager", syncManager)

	return client
}

func newStaleCachedClient(t *testing.T, host string, torrents []qbt.Torrent) *quiqbt.Client {
	t.Helper()

	qbtClient := qbt.NewClient(qbt.Config{Host: host, Timeout: 60}).WithHTTPClient(&http.Client{
		Transport: maindataOnce(t, torrents, http.DefaultTransport),
	})
	syncOpts := qbt.DefaultSyncOptions()
	syncOpts.DynamicSync = true
	syncManager := syncowner.New(qbtClient, syncOpts)
	require.NoError(t, syncManager.Sync(t.Context()))
	ageLastSync(t, syncManager, time.Hour)

	client := &quiqbt.Client{}
	testutil.SetUnexportedField(t, client, "api", qbtClient)
	testutil.SetUnexportedField(t, client, "isHealthy", true)
	testutil.SetUnexportedField(t, client, "lastHealthCheck", time.Now())
	testutil.SetUnexportedField(t, client, "syncManager", syncManager)
	testutil.SetUnexportedField(t, client, "optimisticUpdates", ttlcache.New[string, *quiqbt.OptimisticTorrentUpdate]())

	return client
}

func maindataOnce(t *testing.T, torrents []qbt.Torrent, next http.RoundTripper) http.RoundTripper {
	t.Helper()

	torrentMap := make(map[string]qbt.Torrent, len(torrents))
	for _, torrent := range torrents {
		torrentMap[torrent.Hash] = torrent
	}
	body, err := json.Marshal(map[string]any{"rid": 1, "full_update": true, "torrents": torrentMap})
	require.NoError(t, err)

	var served atomic.Bool
	return testutil.RoundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path == "/api/v2/sync/maindata" && served.CompareAndSwap(false, true) {
			rec := httptest.NewRecorder()
			_, _ = rec.Write(body)
			return rec.Result(), nil
		}
		if next == nil {
			rec := httptest.NewRecorder()
			rec.WriteHeader(http.StatusNotFound)
			return rec.Result(), nil
		}
		return next.RoundTrip(r)
	})
}

func ageLastSync(t *testing.T, owner *syncowner.Owner, age time.Duration) {
	t.Helper()

	syncManager := testutil.UnexportedField(t, reflect.ValueOf(owner).Elem(), "sync").Elem()
	clock := testutil.UnexportedField(t, syncManager, "clock").Addr()
	last := clock.MethodByName("Load").Call(nil)[0]
	require.False(t, last.IsNil(), "no sync ended yet")
	aged := reflect.New(last.Type().Elem())
	aged.Elem().Set(last.Elem())
	syncTime := testutil.UnexportedField(t, aged.Elem(), "last")
	syncTime.Set(reflect.ValueOf(syncTime.Interface().(time.Time).Add(-age)))
	clock.MethodByName("Store").Call([]reflect.Value{aged})

	successful := testutil.UnexportedField(t, syncManager, "lastSuccessfulSync")
	successful.Set(reflect.ValueOf(successful.Interface().(time.Time).Add(-age)))
}

func newTorrentFieldRequest(t *testing.T, instanceID int, payload map[string]any) *http.Request {
	t.Helper()
	return newTorrentFieldRequestWithContext(context.Background(), t, instanceID, payload)
}

func newTorrentFieldRequestWithContext(ctx context.Context, t *testing.T, instanceID int, payload map[string]any) *http.Request {
	t.Helper()

	body, err := json.Marshal(payload)
	require.NoError(t, err)

	req := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/instances/"+strconv.Itoa(instanceID)+"/torrents/field", bytes.NewReader(body))
	routeCtx := chi.NewRouteContext()
	routeCtx.URLParams.Add("instanceID", strconv.Itoa(instanceID))

	return req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, routeCtx))
}
