// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"bytes"
	"context"
	"encoding/json"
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
)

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

	t.Run("edit category passes a held torrent in manual mode", func(t *testing.T) {
		t.Parallel()
		torrents := []qbt.Torrent{
			{Name: "Held", Hash: claimedHash, Category: "tv", AutoManaged: false},
			{Name: "Own", Hash: ownHash, Category: "movies", AutoManaged: true},
		}
		handler, instanceID, mutated := newHandler(t, torrents, false)

		rec := httptest.NewRecorder()
		handler.EditCategory(rec, newCategoryRequest(t, http.MethodPut, instanceID, map[string]any{
			"name":     "tv",
			"savePath": "/data/cat-new",
		}))

		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.Equal(t, []string{"/api/v2/torrents/editCategory"}, *mutated)
	})

	t.Run("remove categories passes a held torrent in another category", func(t *testing.T) {
		t.Parallel()
		torrents := []qbt.Torrent{
			{Name: "Held", Hash: claimedHash, Category: "tv", AutoManaged: true},
			{Name: "Own", Hash: ownHash, Category: "movies", AutoManaged: true},
		}
		handler, instanceID, mutated := newHandler(t, torrents, false)

		rec := httptest.NewRecorder()
		handler.RemoveCategories(rec, newCategoryRequest(t, http.MethodDelete, instanceID, map[string]any{
			"categories": []string{"movies"},
		}))

		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.Equal(t, []string{"/api/v2/torrents/removeCategories"}, *mutated)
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

	t.Run("remove categories rejects newline category names with 400", func(t *testing.T) {
		t.Parallel()
		handler, instanceID, calls := newHandler(t, nil, false)

		rec := httptest.NewRecorder()
		handler.RemoveCategories(rec, newCategoryRequest(t, http.MethodDelete, instanceID, map[string]any{
			"categories": []string{"movies\ntv"},
		}))
		require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
		require.Empty(t, *calls)
	})
}
