// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func newHeldPreferencesHandler(t *testing.T) (*PreferencesHandler, *qbtstub.Server, int) {
	t.Helper()
	downloads := t.TempDir()
	stub := qbtstub.New(t, downloads)
	stub.Add(qbtstub.Torrent{Hash: claimedHash, Name: "Show.S01E01-GRP", SavePath: downloads, AutoTMM: true,
		Layout: qbtstub.NoRootFolder, Files: []string{"Show.S01E01.mkv"}})
	db := testdb.NewMigratedSQLite(t, t.Name())
	instances, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	instance, err := instances.Create(t.Context(), "primary", stub.URL, "", "", nil, nil, false, nil)
	require.NoError(t, err)
	clients, err := qbittorrent.NewClientPool(instances, models.NewInstanceErrorStore(db), time.Minute)
	require.NoError(t, err)
	t.Cleanup(func() { _ = clients.Close() })

	store, err := transfer.NewStore(t.Context(), db)
	require.NoError(t, err)
	require.NoError(t, store.Create(t.Context(), &transfer.Record{
		Kind: transfer.KindTransfer, State: "copying", StartedBy: transfer.StartedByUser,
		SourceInstanceID: instance.ID, TargetInstanceID: instance.ID + 1,
		Members: []transfer.Member{{Hash: heldHash(t, claimedHash), SourceSavePath: downloads, TargetInstanceID: instance.ID + 1}},
	}))
	syncManager := qbittorrent.NewSyncManager(clients, nil)
	syncManager.SetHolds(store)
	return NewPreferencesHandler(syncManager), stub, instance.ID
}

func patchPreferences(t *testing.T, handler *PreferencesHandler, instanceID int, prefs map[string]any) *httptest.ResponseRecorder {
	t.Helper()
	body, err := json.Marshal(prefs)
	require.NoError(t, err)
	req := httptest.NewRequestWithContext(t.Context(), http.MethodPatch, "/api/instances/"+strconv.Itoa(instanceID)+"/preferences", bytes.NewReader(body))
	routeCtx := chi.NewRouteContext()
	routeCtx.URLParams.Add("instanceID", strconv.Itoa(instanceID))
	rec := httptest.NewRecorder()
	handler.UpdatePreferences(rec, req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, routeCtx)))
	return rec
}

func TestUpdatePreferences_RefusesANewDefaultSavePathWhileATransferHoldsAnAutoTMMTorrent(t *testing.T) {
	t.Parallel()
	handler, stub, instanceID := newHeldPreferencesHandler(t)

	rec := patchPreferences(t, handler, instanceID, map[string]any{"save_path": "/data/moved", "dht": false})

	require.Equal(t, http.StatusConflict, rec.Code)
	require.Contains(t, rec.Body.String(), "a Transfer holds this torrent")
	require.Contains(t, rec.Body.String(), `"code":"torrent_held"`)
	require.Zero(t, stub.Writes("app/setPreferences"))

	rec = patchPreferences(t, handler, instanceID, map[string]any{"dht": false})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, 1, stub.Writes("app/setPreferences"))
}

func TestUpdatePreferences_AnswersServiceUnavailableWhenTheHoldCheckCannotRun(t *testing.T) {
	t.Parallel()
	handler, stub, instanceID := newHeldPreferencesHandler(t)
	stub.FailSyncs = 1000

	rec := patchPreferences(t, handler, instanceID, map[string]any{"temp_path": "/data/incomplete-moved"})

	require.Equal(t, http.StatusServiceUnavailable, rec.Code, rec.Body.String())
	require.Zero(t, stub.Writes("app/setPreferences"))
}
