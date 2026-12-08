// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestTheBatchRoutesStartAndReportATransferBatch(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "transfer-batches")
	store, err := transfer.NewStore(t.Context(), db)
	require.NoError(t, err)
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	pool, err := qbittorrent.NewClientPool(instances, models.NewInstanceErrorStore(db), time.Second)
	require.NoError(t, err)
	t.Cleanup(func() { _ = pool.Close() })
	svc := transfer.NewService(t.Context(), transfer.Deps{Store: store, Instances: instances, Sync: qbittorrent.NewSyncManager(pool, nil)})
	t.Cleanup(func() { require.NoError(t, svc.Close(context.Background())) })
	router := chi.NewRouter()
	NewTransfersHandler(svc, store, nil, nil).Routes(router)

	call := func(method, path, body string) *httptest.ResponseRecorder {
		t.Helper()
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(body)))
		return rec
	}
	a, b, c := strings.Repeat("a", 40), strings.Repeat("b", 40), strings.Repeat("c", 40)

	rec := call(http.MethodPost, "/batches", `{"sourceInstanceId":7,"targetInstanceId":8,"selectAll":true}`)
	require.Equal(t, http.StatusBadRequest, rec.Code, "Select all waits for its own ticket")
	for _, ids := range []string{`"sourceInstanceId":0,"targetInstanceId":8`, `"sourceInstanceId":7,"targetInstanceId":0`} {
		rec = call(http.MethodPost, "/batches", `{`+ids+`,"hashes":["`+a+`"]}`)
		require.Equal(t, http.StatusBadRequest, rec.Code, ids)
		require.Contains(t, rec.Body.String(), "sourceInstanceId and targetInstanceId are required", ids)
	}
	rec = call(http.MethodPost, "/batches", `{"sourceInstanceId":7,"targetInstanceId":8,"hashes":[]}`)
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())

	rec = call(http.MethodPost, "/batches", `{"sourceInstanceId":7,"targetInstanceId":8,"hashes":["`+a+`"],`+
		`"targets":[{"instanceId":7,"hash":"`+b+`"},{"instanceId":9,"hash":"`+c+`"}]}`)
	require.Equal(t, http.StatusAccepted, rec.Code, rec.Body.String())
	var started transferBatch
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &started))
	require.Equal(t, 2, started.Total, "the torrent of instance 9 is not in the batch of instance 7")
	svc.Wait()

	rec = call(http.MethodGet, "/batches", "")
	require.Equal(t, http.StatusOK, rec.Code)
	var list transferBatchList
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &list))
	require.Len(t, list.Batches, 1)
	require.Equal(t, svc.Boot(), list.Boot)
	rec = call(http.MethodGet, "/?filter=active", "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var transfers transferListResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &transfers))
	require.Equal(t, []int64{started.ID}, transfers.BatchIDs, "a page that does not read the batches learns of a new batch from the Transfers list")
	ended := list.Batches[0]
	require.False(t, ended.Running)
	require.NotNil(t, ended.EndedAt)
	require.Equal(t, 2, ended.Planned)
	require.Equal(t, []transferBatchSkip{{Kind: "refused", Reason: "Instance 7 does not exist.", Torrents: 2}}, ended.Skipped)

	require.Equal(t, http.StatusNotFound, call(http.MethodPost, "/batches/99/stop", "").Code)
	require.Equal(t, http.StatusNoContent, call(http.MethodDelete, "/batches/"+strconv.FormatInt(started.ID, 10), "").Code)
	rec = call(http.MethodGet, "/batches", "")
	require.JSONEq(t, `{"boot":`+strconv.FormatInt(svc.Boot(), 10)+`,"batches":[]}`, rec.Body.String())
	rec = call(http.MethodGet, "/?filter=active", "")
	require.Contains(t, rec.Body.String(), `"batchIds":[]`)
}
