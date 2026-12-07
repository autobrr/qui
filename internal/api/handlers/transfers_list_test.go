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

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestTheTransferListAnswersOnePage(t *testing.T) {
	store, err := transfer.NewStore(t.Context(), testdb.NewMigratedSQLite(t, "transfer-list-page"))
	require.NoError(t, err)
	hashes := []string{strings.Repeat("a", 40), strings.Repeat("b", 40), strings.Repeat("c", 40)}
	ids := make([]int64, 0, len(hashes))
	for _, hash := range hashes {
		record := &transfer.Record{
			Kind: transfer.KindTransfer, State: transfer.StateWaiting, StartedBy: transfer.StartedByUser,
			SourceInstanceID: 1, TargetInstanceID: 2, Size: 4 << 30,
			Members: []transfer.Member{{Hash: heldHash(t, hash), Name: "Name " + hash, SourceSavePath: "/src", TargetInstanceID: 2}},
		}
		require.NoError(t, store.Create(t.Context(), record))
		ids = append(ids, record.ID)
	}
	h := NewTransfersHandler(&transfer.Service{}, store, nil, nil)

	list := func(query string) (int, transferListResponse) {
		t.Helper()
		rec := httptest.NewRecorder()
		h.List(rec, httptest.NewRequest(http.MethodGet, "/api/transfers"+query, nil))
		var res transferListResponse
		if rec.Code == http.StatusOK {
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &res))
		}
		return rec.Code, res
	}
	rowIDs := func(res transferListResponse) []int64 {
		out := make([]int64, 0, len(res.Rows))
		for _, row := range res.Rows {
			out = append(out, row.ID)
		}
		return out
	}

	code, res := list("?limit=2&offset=1")
	require.Equal(t, http.StatusOK, code)
	require.Equal(t, []int64{ids[1], ids[0]}, rowIDs(res), "the page after the newest row")
	require.Equal(t, 3, res.Counts.Waiting, "the counts hold the rows of every page")
	require.Equal(t, int64(4<<30), res.Rows[0].Size, "a row has the size of its torrent")

	code, res = list("")
	require.Equal(t, http.StatusOK, code)
	require.Equal(t, []int64{ids[2], ids[1], ids[0]}, rowIDs(res), "without a limit, the first page of the default size")

	copying, err := store.Get(t.Context(), ids[2])
	require.NoError(t, err)
	copying.State = transfer.StateFinishing
	copying.Steps = append(copying.Steps, transfer.Step{Name: "remove from source", Detail: "Show.S01.1080p-GRP/episode.mkv"})
	require.NoError(t, store.Save(t.Context(), copying))
	rec := httptest.NewRecorder()
	h.List(rec, httptest.NewRequest(http.MethodGet, "/api/transfers?limit=1", nil))
	require.Equal(t, http.StatusOK, rec.Code)
	require.Contains(t, rec.Body.String(), `"step":"remove from source"`, "a row names the step it is at")
	require.NotContains(t, rec.Body.String(), "Show.S01.1080p-GRP", "a row leaves out the detail of the step")

	for _, query := range []string{"?limit=0", "?limit=501", "?limit=many", "?offset=-1", "?offset=next"} {
		code, _ := list(query)
		require.Equal(t, http.StatusBadRequest, code, query)
	}
}

func TestTheDetailOfAnEndedTransferNamesNoStep(t *testing.T) {
	store, err := transfer.NewStore(t.Context(), testdb.NewMigratedSQLite(t, "transfer-detail-step"))
	require.NoError(t, err)
	record := &transfer.Record{
		Kind: transfer.KindTransfer, State: transfer.StateWaiting, StartedBy: transfer.StartedByUser,
		SourceInstanceID: 1, TargetInstanceID: 2,
		Members: []transfer.Member{{Hash: heldHash(t, strings.Repeat("a", 40)), Name: "Show.S01.1080p-GRP", SourceSavePath: "/src", TargetInstanceID: 2}},
	}
	require.NoError(t, store.Create(t.Context(), record))
	record.State = transfer.StateDone
	record.Steps = []transfer.Step{{Name: "prepare"}, {Name: "clean up"}, {Name: string(transfer.StateDone)}}
	require.NoError(t, store.Save(t.Context(), record))
	require.NoError(t, store.Finish(t.Context(), record.ID, transfer.StateDone))
	h := NewTransfersHandler(&transfer.Service{}, store, nil, nil)

	routes := chi.NewRouteContext()
	routes.URLParams.Add("transferID", strconv.FormatInt(record.ID, 10))
	req := httptest.NewRequest(http.MethodGet, "/api/transfers/1", nil)
	rec := httptest.NewRecorder()
	h.Get(rec, req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, routes)))
	require.Equal(t, http.StatusOK, rec.Code)
	var res transferDetail
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &res))
	require.Empty(t, res.Step, "an ended Transfer names no step, as in the list")
	require.Equal(t, "/src", res.Members[0].SourceSavePath)
}
