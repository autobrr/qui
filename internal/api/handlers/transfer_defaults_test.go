// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"encoding/json/v2"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestTheTransferDefaultsRoutesKeepASaveAndDropADeletedTarget(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "transfer-defaults")
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	home, err := instances.Create(t.Context(), "home", "http://example.invalid", "", "", nil, nil, false, nil)
	require.NoError(t, err)
	store, err := transfer.NewStore(t.Context(), db)
	require.NoError(t, err)
	h := NewTransfersHandler(nil, store, nil, nil)

	read := func() map[string]any {
		rec := httptest.NewRecorder()
		h.Defaults(rec, httptest.NewRequest(http.MethodGet, "/api/transfers/defaults", nil))
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		var got map[string]any
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
		return got
	}
	require.Equal(t, map[string]any{
		"targetInstanceId": nil, "savePath": "", "savePathFromSource": false, "category": "", "categoryFromSource": true,
		"tags": []any{}, "tagsFromSource": true, "leaveCrossSeeds": false, "after": "removeWithFiles", "leaveStopped": false, "way": "auto",
	}, read())

	body := fmt.Sprintf(`{"targetInstanceId":%d,"savePath":"/data/films","category":"films","tags":["moved"],"tagsFromSource":true,`+
		`"leaveCrossSeeds":true,"after":"keepFiles","leaveStopped":true,"way":"copy"}`, home.ID)
	rec := httptest.NewRecorder()
	h.SaveDefaults(rec, httptest.NewRequest(http.MethodPut, "/api/transfers/defaults", strings.NewReader(body)))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.JSONEq(t, body[:len(body)-1]+`,"savePathFromSource":false,"categoryFromSource":false}`, rec.Body.String())

	require.NoError(t, instances.Delete(t.Context(), home.ID))
	require.Nil(t, read()["targetInstanceId"], "a deleted target reads as no target")
}

func TestASaveOfTransferDefaultsWithAPartFromTheSourceAndAValueGets400(t *testing.T) {
	h := NewTransfersHandler(nil, nil, nil, nil)
	for _, tc := range []struct {
		name, body, want string
	}{
		{"category", `{"category":"tv","categoryFromSource":true,"after":"removeWithFiles","way":"auto"}`,
			"categoryFromSource and category cannot both be set"},
		{"save path", `{"savePath":"/data","savePathFromSource":true,"after":"removeWithFiles","way":"auto"}`,
			"savePathFromSource and savePath cannot both be set"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			h.SaveDefaults(rec, httptest.NewRequest(http.MethodPut, "/api/transfers/defaults", strings.NewReader(tc.body)))

			require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
			var res ErrorResponse
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &res))
			require.Equal(t, tc.want, res.Error)
		})
	}
}
