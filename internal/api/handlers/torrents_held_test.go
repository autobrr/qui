// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"maps"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil"
	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/pkg/infohash"
)

const (
	claimedHash = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	helperHash  = "ffffffffffffffffffffffffffffffffffffffff"
	ownHash     = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
)

func newHeldHandler(t *testing.T) (*TorrentsHandler, int, *[]string) {
	t.Helper()
	return newGatedHandler(t, nil, func(store *transfer.Store, instanceID int) {
		require.NoError(t, store.Create(t.Context(), &transfer.Record{
			Kind: transfer.KindTransfer, State: "copying", StartedBy: transfer.StartedByUser,
			SourceInstanceID: instanceID, TargetInstanceID: instanceID + 1,
			Members: []transfer.Member{{Hash: heldHash(t, claimedHash), SourceSavePath: "/src", TargetInstanceID: instanceID + 1}},
		}))
		require.NoError(t, store.RegisterHelper(t.Context(), transfer.Helper{
			InstanceID: instanceID, Hash: heldHash(t, helperHash), Random: []byte("salt"), Owner: transfer.OwnerShare, OwnerID: 1,
		}))
	})
}

func TestBulkAction_RefusesDeleteAndMoveOfHeldTorrents(t *testing.T) {
	t.Parallel()

	actions := map[string]map[string]any{
		"delete":          {"action": "delete"},
		"deleteWithFiles": {"action": "deleteWithFiles"},
		"setLocation":     {"action": "setLocation", "location": "/data/elsewhere"},
		"setCategory":     {"action": "setCategory", "category": "tv"},
		"toggleAutoTMM":   {"action": "toggleAutoTMM", "enable": true},
	}
	held := map[string]string{
		claimedHash:             "a Transfer holds this torrent",
		helperHash:              "qui added this torrent for a Transfer or a Share",
		"cccc|" + claimedHash:   "a Transfer holds this torrent",
		" " + claimedHash + " ": "a Transfer holds this torrent",
	}
	for name, payload := range actions {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			handler, instanceID, mutated := newHeldHandler(t)
			for hash, reason := range held {
				body := map[string]any{"hashes": []string{ownHash, hash}}
				maps.Copy(body, payload)

				rec := httptest.NewRecorder()
				handler.BulkAction(rec, newTorrentFieldRequest(t, instanceID, body))

				require.Equal(t, http.StatusConflict, rec.Code, hash)
				require.Contains(t, rec.Body.String(), reason)
			}
			require.Empty(t, *mutated, "a refused action changes no torrent of the selection")
		})
	}
}

func TestRenameRefusesHeldTorrents(t *testing.T) {
	t.Parallel()

	renames := map[string]struct {
		call    func(*TorrentsHandler) http.HandlerFunc
		payload map[string]any
	}{
		"torrent":       {func(h *TorrentsHandler) http.HandlerFunc { return h.RenameTorrent }, map[string]any{"name": "New name"}},
		"file":          {func(h *TorrentsHandler) http.HandlerFunc { return h.RenameTorrentFile }, map[string]any{"oldPath": "a.mkv", "newPath": "b.mkv"}},
		"folder":        {func(h *TorrentsHandler) http.HandlerFunc { return h.RenameTorrentFolder }, map[string]any{"oldPath": "a", "newPath": "b"}},
		"file priority": {func(h *TorrentsHandler) http.HandlerFunc { return h.SetTorrentFilePriority }, map[string]any{"indices": []int{0}, "priority": 0}},
	}
	for name, rename := range renames {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			handler, instanceID, _ := newHeldHandler(t)
			for _, hash := range []string{claimedHash, helperHash} {
				rec := httptest.NewRecorder()
				rename.call(handler)(rec, newTorrentHashRequest(t, instanceID, hash, rename.payload))

				require.Equal(t, http.StatusConflict, rec.Code, rec.Body.String())
			}
		})
	}
}

func TestBulkAction_DeletesATorrentThatNoTransferHolds(t *testing.T) {
	t.Parallel()
	handler, instanceID, _ := newHybridHeldHandler(t)
	deleter := &recordingDeleter{}
	handler.deleter = deleter

	rec := httptest.NewRecorder()
	handler.BulkAction(rec, newTorrentFieldRequest(t, instanceID, map[string]any{"action": "deleteWithFiles", "hashes": []string{"9999999999999999999999999999999999999999"}}))

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, []bool{true}, deleter.deleteFiles)
}

func newTorrentHashRequest(t *testing.T, instanceID int, hash string, payload map[string]any) *http.Request {
	t.Helper()
	body, err := json.Marshal(payload)
	require.NoError(t, err)
	req := httptest.NewRequestWithContext(t.Context(), http.MethodPut, "/", bytes.NewReader(body))
	routeCtx := chi.NewRouteContext()
	routeCtx.URLParams.Add("instanceID", strconv.Itoa(instanceID))
	routeCtx.URLParams.Add("hash", hash)
	return req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, routeCtx))
}

func heldHash(t *testing.T, s string) infohash.Hash {
	t.Helper()
	hash, err := infohash.Parse(s)
	require.NoError(t, err)
	return hash
}

func newHybridHeldHandler(t *testing.T) (*TorrentsHandler, int, *[]string) {
	t.Helper()

	const (
		claimedV1 = "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"
		claimedV2 = "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1b2b2b2b2b2b2b2b2b2b2b2b2"
		helperV1  = "c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3"
		helperV2  = "c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3d4d4d4d4d4d4d4d4d4d4d4d4"
		revClaim1 = "e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5"
		revClaim2 = "e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5f6f6f6f6f6f6f6f6f6f6f6f6"
		revHelp1  = "1212121212121212121212121212121212121212"
		revHelp2  = "1212121212121212121212121212121212121212343434343434343434343434"
		freeHash  = "9999999999999999999999999999999999999999"
	)

	torrents := []qbt.Torrent{
		{Name: "ClaimedV1", Hash: claimedV1, InfohashV1: claimedV1, InfohashV2: claimedV2},
		{Name: "HelperV1", Hash: helperV1, InfohashV1: helperV1, InfohashV2: helperV2},
		{Name: "RevClaim", Hash: revClaim1, InfohashV1: revClaim1, InfohashV2: revClaim2},
		{Name: "RevHelp", Hash: revHelp1, InfohashV1: revHelp1, InfohashV2: revHelp2},
		{Name: "Free", Hash: freeHash},
	}
	return newGatedHandler(t, torrents, func(store *transfer.Store, instanceID int) {
		require.NoError(t, store.Create(t.Context(), &transfer.Record{
			Kind: transfer.KindTransfer, State: "copying", StartedBy: transfer.StartedByUser,
			SourceInstanceID: instanceID, TargetInstanceID: instanceID + 1,
			Members: []transfer.Member{
				{Hash: heldHash(t, claimedV1), SourceSavePath: "/src", TargetInstanceID: instanceID + 1},
				{Hash: heldHash(t, revClaim2), SourceSavePath: "/src", TargetInstanceID: instanceID + 1},
			},
		}))
		require.NoError(t, store.RegisterHelper(t.Context(), transfer.Helper{
			InstanceID: instanceID, Hash: heldHash(t, helperV1), Random: []byte("salt"), Owner: transfer.OwnerShare, OwnerID: 1,
		}))
		require.NoError(t, store.RegisterHelper(t.Context(), transfer.Helper{
			InstanceID: instanceID, Hash: heldHash(t, revHelp2), Random: []byte("salt2"), Owner: transfer.OwnerShare, OwnerID: 2,
		}))
	})
}

func newGatedHandler(t *testing.T, torrents []qbt.Torrent, hold func(store *transfer.Store, instanceID int)) (*TorrentsHandler, int, *[]string) {
	t.Helper()
	db := testdb.NewMigratedSQLite(t, "torrents-hybrid-held")
	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	clientPool, err := qbittorrent.NewClientPool(instanceStore, models.NewInstanceErrorStore(db), 60*time.Second)
	require.NoError(t, err)
	t.Cleanup(func() { _ = clientPool.Close() })

	byHash := make(map[string]qbt.Torrent, len(torrents))
	for _, torrent := range torrents {
		byHash[torrent.Hash] = torrent
	}
	maindata, err := json.Marshal(map[string]any{"rid": 1, "full_update": true, "torrents": byHash})
	require.NoError(t, err)

	var mu sync.Mutex
	var mutated []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/app/webapiVersion":
			_, _ = w.Write([]byte("2.9.3"))
			return
		case "/api/v2/sync/maindata":
			_, _ = w.Write(maindata)
			return
		default:
			if strings.HasPrefix(r.URL.Path, "/api/v2/torrents/") {
				mu.Lock()
				mutated = append(mutated, r.URL.Path)
				mu.Unlock()
			}
		}
		_, _ = w.Write([]byte("Ok."))
	}))
	t.Cleanup(srv.Close)

	instance, err := instanceStore.Create(t.Context(), "alpha", srv.URL, "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)

	client := newStaleCachedClient(t, srv.URL, torrents)
	require.NoError(t, client.RefreshCapabilities(t.Context()))
	testutil.SetUnexportedField(t, clientPool, "clients", map[int]*qbittorrent.Client{instance.ID: client})

	store, err := transfer.NewStore(t.Context(), db)
	require.NoError(t, err)
	hold(store, instance.ID)
	syncManager := qbittorrent.NewSyncManager(clientPool, nil)
	syncManager.SetHolds(store)
	return NewTorrentsHandler(syncManager, nil, instanceStore, nil), instance.ID, &mutated
}

func TestBulkAction_RefusesDeleteAndMoveOfHeldHybridTorrentsByOtherHash(t *testing.T) {
	t.Parallel()

	actions := map[string]map[string]any{
		"delete":          {"action": "delete"},
		"deleteWithFiles": {"action": "deleteWithFiles"},
		"setLocation":     {"action": "setLocation", "location": "/data/elsewhere"},
		"setCategory":     {"action": "setCategory", "category": "tv"},
		"toggleAutoTMM":   {"action": "toggleAutoTMM", "enable": true},
	}
	variants := []struct {
		name   string
		hash   string
		reason string
	}{
		{"claimed v1 requested by v2", "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1b2b2b2b2b2b2b2b2b2b2b2b2", "a Transfer holds this torrent"},
		{"claimed v1 requested by uppercase v2", "A1A1A1A1A1A1A1A1A1A1A1A1A1A1A1A1A1A1A1A1B2B2B2B2B2B2B2B2B2B2B2B2", "a Transfer holds this torrent"},
		{"helper v1 requested by v2", "c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3d4d4d4d4d4d4d4d4d4d4d4d4", "qui added this torrent for a Transfer or a Share"},
		{"claimed v2 requested by v1", "e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5", "a Transfer holds this torrent"},
		{"helper v2 requested by v1", "1212121212121212121212121212121212121212", "qui added this torrent for a Transfer or a Share"},
	}

	for actionName, payload := range actions {
		t.Run(actionName, func(t *testing.T) {
			t.Parallel()
			handler, instanceID, mutated := newHybridHeldHandler(t)
			for _, tc := range variants {
				body := map[string]any{"hashes": []string{"9999999999999999999999999999999999999999", tc.hash}}
				maps.Copy(body, payload)

				rec := httptest.NewRecorder()
				handler.BulkAction(rec, newTorrentFieldRequest(t, instanceID, body))

				require.Equal(t, http.StatusConflict, rec.Code, tc.name)
				require.Contains(t, rec.Body.String(), tc.reason, tc.name)
			}
			require.Empty(t, *mutated, "no qBittorrent mutation should run for refused held hybrid torrents")
		})
	}
}

func TestRenameRefusesHeldHybridTorrentsByOtherHash(t *testing.T) {
	t.Parallel()

	renames := map[string]struct {
		call    func(*TorrentsHandler) http.HandlerFunc
		payload map[string]any
	}{
		"torrent": {func(h *TorrentsHandler) http.HandlerFunc { return h.RenameTorrent }, map[string]any{"name": "New name"}},
		"file":    {func(h *TorrentsHandler) http.HandlerFunc { return h.RenameTorrentFile }, map[string]any{"oldPath": "a.mkv", "newPath": "b.mkv"}},
		"folder":  {func(h *TorrentsHandler) http.HandlerFunc { return h.RenameTorrentFolder }, map[string]any{"oldPath": "a", "newPath": "b"}},
	}
	otherHashes := []string{
		"a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1b2b2b2b2b2b2b2b2b2b2b2b2",
		"c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3d4d4d4d4d4d4d4d4d4d4d4d4",
		"e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5",
		"1212121212121212121212121212121212121212",
	}
	for name, rename := range renames {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			handler, instanceID, mutated := newHybridHeldHandler(t)
			for _, hash := range otherHashes {
				rec := httptest.NewRecorder()
				rename.call(handler)(rec, newTorrentHashRequest(t, instanceID, hash, rename.payload))

				require.Equal(t, http.StatusConflict, rec.Code, rec.Body.String())
			}
			require.Empty(t, *mutated, "no qBittorrent rename should run for refused held hybrid torrents")
		})
	}
}

func TestRespondIfHeld_RefreshesAStaleSnapshotOrFailsClosedWhenTheSyncFails(t *testing.T) {
	t.Parallel()

	const (
		claimedV1 = "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"
		claimedV2 = "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1b2b2b2b2b2b2b2b2b2b2b2b2"
	)

	t.Run("fresh sync reveals held hybrid torrent when cached snapshot is empty", func(t *testing.T) {
		t.Parallel()

		db := testdb.NewMigratedSQLite(t, "torrents-hybrid-fresh")
		instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
		require.NoError(t, err)
		clientPool, err := qbittorrent.NewClientPool(instanceStore, models.NewInstanceErrorStore(db), 60*time.Second)
		require.NoError(t, err)
		t.Cleanup(func() { _ = clientPool.Close() })

		var mu sync.Mutex
		var deleted []string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/api/v2/sync/maindata":
				_, _ = w.Write([]byte(`{"rid":1,"full_update":true,"torrents":{"` + claimedV1 + `":{"name":"ClaimedHybrid","hash":"` + claimedV1 + `","infohash_v1":"` + claimedV1 + `","infohash_v2":"` + claimedV2 + `"}}}`))
				return
			case "/api/v2/torrents/delete":
				mu.Lock()
				deleted = append(deleted, r.URL.Path)
				mu.Unlock()
			}
			_, _ = w.Write([]byte("Ok."))
		}))
		t.Cleanup(srv.Close)

		instance, err := instanceStore.Create(t.Context(), "alpha", srv.URL, "user", "pass", nil, nil, false, nil)
		require.NoError(t, err)
		testutil.SetUnexportedField(t, clientPool, "clients", map[int]*qbittorrent.Client{
			instance.ID: newStaleCachedClient(t, srv.URL, nil),
		})

		store, err := transfer.NewStore(t.Context(), db)
		require.NoError(t, err)
		require.NoError(t, store.Create(t.Context(), &transfer.Record{
			Kind: transfer.KindTransfer, State: "copying", StartedBy: transfer.StartedByUser,
			SourceInstanceID: instance.ID, TargetInstanceID: instance.ID + 1,
			Members: []transfer.Member{{Hash: heldHash(t, claimedV1), SourceSavePath: "/src", TargetInstanceID: instance.ID + 1}},
		}))

		syncManager := qbittorrent.NewSyncManager(clientPool, nil)
		syncManager.SetHolds(store)
		handler := NewTorrentsHandler(syncManager, nil, instanceStore, nil)

		rec := httptest.NewRecorder()
		handler.BulkAction(rec, newTorrentFieldRequest(t, instance.ID, map[string]any{
			"action": "delete",
			"hashes": []string{claimedV2},
		}))

		require.Equal(t, http.StatusConflict, rec.Code, rec.Body.String())
		require.Contains(t, rec.Body.String(), "a Transfer holds this torrent")
		require.Empty(t, deleted)
	})

	t.Run("a failed sync answers 503 and changes nothing", func(t *testing.T) {
		t.Parallel()

		db := testdb.NewMigratedSQLite(t, "torrents-hybrid-sync-fails")
		instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
		require.NoError(t, err)
		clientPool, err := qbittorrent.NewClientPool(instanceStore, models.NewInstanceErrorStore(db), 60*time.Second)
		require.NoError(t, err)
		t.Cleanup(func() { _ = clientPool.Close() })

		var mu sync.Mutex
		var deleted []string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/api/v2/sync/maindata":
				http.Error(w, "down", http.StatusInternalServerError)
				return
			case "/api/v2/torrents/delete":
				mu.Lock()
				deleted = append(deleted, r.URL.Path)
				mu.Unlock()
			}
			_, _ = w.Write([]byte("Ok."))
		}))
		t.Cleanup(srv.Close)

		instance, err := instanceStore.Create(t.Context(), "alpha", srv.URL, "user", "pass", nil, nil, false, nil)
		require.NoError(t, err)
		testutil.SetUnexportedField(t, clientPool, "clients", map[int]*qbittorrent.Client{
			instance.ID: newStaleCachedClient(t, srv.URL, nil),
		})

		store, err := transfer.NewStore(t.Context(), db)
		require.NoError(t, err)
		require.NoError(t, store.Create(t.Context(), &transfer.Record{
			Kind: transfer.KindTransfer, State: "copying", StartedBy: transfer.StartedByUser,
			SourceInstanceID: instance.ID, TargetInstanceID: instance.ID + 1,
			Members: []transfer.Member{{Hash: heldHash(t, claimedV1), SourceSavePath: "/src", TargetInstanceID: instance.ID + 1}},
		}))

		syncManager := qbittorrent.NewSyncManager(clientPool, nil)
		syncManager.SetHolds(store)
		handler := NewTorrentsHandler(syncManager, nil, instanceStore, nil)

		rec := httptest.NewRecorder()
		handler.BulkAction(rec, newTorrentFieldRequest(t, instance.ID, map[string]any{
			"action": "delete",
			"hashes": []string{claimedV2},
		}))

		require.Equal(t, http.StatusServiceUnavailable, rec.Code, rec.Body.String())
		require.Empty(t, deleted)
	})
}

func TestBulkAction_MovesTheRestWhenOneTorrentIsGoneFromQBittorrent(t *testing.T) {
	t.Parallel()
	handler, instanceID, mutated := newHybridHeldHandler(t)

	rec := httptest.NewRecorder()
	handler.BulkAction(rec, newTorrentFieldRequest(t, instanceID, map[string]any{
		"action":   "setLocation",
		"location": "/data/elsewhere",
		"hashes":   []string{"9999999999999999999999999999999999999999", "7777777777777777777777777777777777777777"},
	}))

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, []string{"/api/v2/torrents/setLocation"}, *mutated)
}

func TestBulkActionOverTwoInstancesChangesNothingWhenTheSecondHoldsATorrent(t *testing.T) {
	t.Parallel()
	handler, instanceID, mutated := newGatedHandler(t, []qbt.Torrent{{Name: "Own", Hash: ownHash}}, func(store *transfer.Store, instanceID int) {
		require.NoError(t, store.Create(t.Context(), &transfer.Record{
			Kind: transfer.KindTransfer, State: "copying", StartedBy: transfer.StartedByUser,
			SourceInstanceID: instanceID + 1, TargetInstanceID: instanceID + 2,
			Members: []transfer.Member{{Hash: heldHash(t, claimedHash), SourceSavePath: "/src", TargetInstanceID: instanceID + 2}},
		}))
	})

	rec := httptest.NewRecorder()
	handler.BulkAction(rec, newTorrentFieldRequest(t, allInstancesID, map[string]any{
		"action":   "setLocation",
		"location": "/data/elsewhere",
		"targets": []map[string]any{
			{"instanceId": instanceID, "hash": ownHash},
			{"instanceId": instanceID + 1, "hash": claimedHash},
		},
	}))

	require.Equal(t, http.StatusConflict, rec.Code, rec.Body.String())
	require.Contains(t, rec.Body.String(), "a Transfer holds this torrent")
	require.Empty(t, *mutated, "the first instance moves nothing when the second refuses")
}

func newCategoryRequest(t *testing.T, method string, instanceID int, payload map[string]any) *http.Request {
	t.Helper()
	body, err := json.Marshal(payload)
	require.NoError(t, err)
	req := httptest.NewRequestWithContext(t.Context(), method, "/", bytes.NewReader(body))
	routeCtx := chi.NewRouteContext()
	routeCtx.URLParams.Add("instanceID", strconv.Itoa(instanceID))
	return req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, routeCtx))
}

func TestCategoryRoutesRefuseHeldTorrentsAndFailedSync(t *testing.T) {
	t.Parallel()

	seedHolds := func(store *transfer.Store, instanceID int) {
		require.NoError(t, store.Create(t.Context(), &transfer.Record{
			Kind: transfer.KindTransfer, State: "copying", StartedBy: transfer.StartedByUser,
			SourceInstanceID: instanceID, TargetInstanceID: instanceID + 1,
			Members: []transfer.Member{{Hash: heldHash(t, claimedHash), SourceSavePath: "/src", TargetInstanceID: instanceID + 1}},
		}))
		require.NoError(t, store.RegisterHelper(t.Context(), transfer.Helper{
			InstanceID: instanceID, Hash: heldHash(t, helperHash), Random: []byte("salt"), Owner: transfer.OwnerShare, OwnerID: 1,
		}))
	}

	newHandler := func(t *testing.T, torrents []qbt.Torrent, failSync bool) (*TorrentsHandler, int, *[]string) {
		t.Helper()
		db := testdb.NewMigratedSQLite(t, "category-held")
		instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
		require.NoError(t, err)
		clientPool, err := qbittorrent.NewClientPool(instanceStore, models.NewInstanceErrorStore(db), 60*time.Second)
		require.NoError(t, err)
		t.Cleanup(func() { _ = clientPool.Close() })

		byHash := make(map[string]qbt.Torrent, len(torrents))
		for _, torrent := range torrents {
			byHash[torrent.Hash] = torrent
		}
		maindata, err := json.Marshal(map[string]any{"rid": 1, "full_update": true, "torrents": byHash})
		require.NoError(t, err)

		var mu sync.Mutex
		var calls []string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/api/v2/app/webapiVersion":
				_, _ = w.Write([]byte("2.9.3"))
				return
			case "/api/v2/sync/maindata":
				if failSync {
					http.Error(w, "down", http.StatusInternalServerError)
					return
				}
				_, _ = w.Write(maindata)
				return
			case "/api/v2/torrents/categories":
				_, _ = w.Write([]byte(`{"tv":{"name":"tv","savePath":"/data/cat-tv"},"movies":{"name":"movies","savePath":"/data/cat-movies"}}`))
				return
			default:
				if strings.HasPrefix(r.URL.Path, "/api/v2/torrents/") {
					mu.Lock()
					calls = append(calls, r.URL.Path)
					mu.Unlock()
				}
			}
			_, _ = w.Write([]byte("Ok."))
		}))
		t.Cleanup(srv.Close)

		instance, err := instanceStore.Create(t.Context(), "alpha", srv.URL, "user", "pass", nil, nil, false, nil)
		require.NoError(t, err)
		client := newStaleCachedClient(t, srv.URL, torrents)
		require.NoError(t, client.RefreshCapabilities(t.Context()))
		testutil.SetUnexportedField(t, clientPool, "clients", map[int]*qbittorrent.Client{instance.ID: client})

		store, err := transfer.NewStore(t.Context(), db)
		require.NoError(t, err)
		seedHolds(store, instance.ID)

		syncManager := qbittorrent.NewSyncManager(clientPool, nil)
		syncManager.SetHolds(store)
		return NewTorrentsHandler(syncManager, nil, instanceStore, nil), instance.ID, &calls
	}

	t.Run("edit category refuses held auto-managed torrent but allows manual mode", func(t *testing.T) {
		t.Parallel()
		for _, tc := range []struct {
			name        string
			autoManaged bool
			category    string
			editCat     string
			wantCode    int
		}{
			{"claimed auto-managed in category", true, "tv", "tv", http.StatusConflict},
			{"claimed auto-managed in subcategory", true, "tv/hd", "tv", http.StatusConflict},
			{"manual mode in category", false, "tv", "tv", http.StatusOK},
			{"unrelated category", true, "tv", "movies", http.StatusOK},
		} {
			t.Run(tc.name, func(t *testing.T) {
				t.Parallel()
				torrents := []qbt.Torrent{
					{Name: "Held", Hash: claimedHash, Category: tc.category, AutoManaged: tc.autoManaged},
					{Name: "Own", Hash: ownHash, Category: "movies", AutoManaged: true},
				}
				handler, instanceID, mutated := newHandler(t, torrents, false)

				rec := httptest.NewRecorder()
				handler.EditCategory(rec, newCategoryRequest(t, http.MethodPut, instanceID, map[string]any{
					"name":     tc.editCat,
					"savePath": "/data/cat-new",
				}))

				require.Equal(t, tc.wantCode, rec.Code, rec.Body.String())
				if tc.wantCode == http.StatusConflict {
					require.Contains(t, rec.Body.String(), "a Transfer holds this torrent")
					require.Empty(t, *mutated)
				} else {
					require.Equal(t, []string{"/api/v2/torrents/editCategory"}, *mutated)
				}
			})
		}
	})

	t.Run("remove categories refuses held torrents regardless of AutoManaged", func(t *testing.T) {
		t.Parallel()
		for _, tc := range []struct {
			name        string
			hash        string
			autoManaged bool
			category    string
			categories  []string
			wantCode    int
			wantMsg     string
		}{
			{"claimed auto-managed", claimedHash, true, "tv", []string{"movies", "tv"}, http.StatusConflict, "a Transfer holds this torrent"},
			{"claimed manual mode", claimedHash, false, "tv", []string{"tv"}, http.StatusConflict, "a Transfer holds this torrent"},
			{"helper in subcategory", helperHash, false, "tv/hd", []string{"tv"}, http.StatusConflict, "qui added this torrent for a Transfer or a Share"},
			{"unrelated category", claimedHash, true, "tv", []string{"movies"}, http.StatusOK, ""},
		} {
			t.Run(tc.name, func(t *testing.T) {
				t.Parallel()
				torrents := []qbt.Torrent{
					{Name: "Held", Hash: tc.hash, Category: tc.category, AutoManaged: tc.autoManaged},
					{Name: "Own", Hash: ownHash, Category: "movies", AutoManaged: true},
				}
				handler, instanceID, mutated := newHandler(t, torrents, false)

				rec := httptest.NewRecorder()
				handler.RemoveCategories(rec, newCategoryRequest(t, http.MethodDelete, instanceID, map[string]any{
					"categories": tc.categories,
				}))

				require.Equal(t, tc.wantCode, rec.Code, rec.Body.String())
				if tc.wantCode == http.StatusConflict {
					require.Contains(t, rec.Body.String(), tc.wantMsg)
					require.Empty(t, *mutated)
				} else {
					require.Equal(t, []string{"/api/v2/torrents/removeCategories"}, *mutated)
				}
			})
		}
	})

	t.Run("failed sync answers 503 for category routes and mutates nothing", func(t *testing.T) {
		t.Parallel()
		handler, instanceID, calls := newHandler(t, nil, true)

		editRec := httptest.NewRecorder()
		handler.EditCategory(editRec, newCategoryRequest(t, http.MethodPut, instanceID, map[string]any{
			"name":     "tv",
			"savePath": "/data/cat-new",
		}))
		require.Equal(t, http.StatusServiceUnavailable, editRec.Code, editRec.Body.String())

		delRec := httptest.NewRecorder()
		handler.RemoveCategories(delRec, newCategoryRequest(t, http.MethodDelete, instanceID, map[string]any{
			"categories": []string{"tv"},
		}))
		require.Equal(t, http.StatusServiceUnavailable, delRec.Code, delRec.Body.String())

		require.Empty(t, *calls)
	})
}
