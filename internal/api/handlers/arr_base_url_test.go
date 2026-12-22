// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/arr"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestArrHandlerRefusesABaseURLWithAQueryOrFragment(t *testing.T) {
	var requests atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		requests.Add(1)
		w.WriteHeader(http.StatusTeapot)
	}))
	t.Cleanup(upstream.Close)

	db := testdb.NewMigratedSQLite(t, "arr-base-url")
	store, err := models.NewArrInstanceStore(db, []byte(strings.Repeat("k", 32)))
	require.NoError(t, err)
	h := NewArrHandler(store, arr.NewService(store, models.NewArrIDCacheStore(db)))
	existing, err := store.Create(t.Context(), models.ArrInstanceTypeSonarr, "sonarr", "http://sonarr.test", "api-key", nil, nil, true, 1, 15)
	require.NoError(t, err)

	send := func(handle http.HandlerFunc, baseURL string) *httptest.ResponseRecorder {
		routes := chi.NewRouteContext()
		routes.URLParams.Add("id", strconv.Itoa(existing.ID))
		body := fmt.Sprintf(`{"type":"sonarr","name":"other","base_url":%q,"api_key":"api-key","enabled":true}`, baseURL)
		r := httptest.NewRequestWithContext(context.WithValue(t.Context(), chi.RouteCtxKey, routes), http.MethodPost, "/", strings.NewReader(body))
		w := httptest.NewRecorder()
		handle(w, r)
		return w
	}

	for _, suffix := range []string{"/private#", "/private?x="} {
		for name, handle := range map[string]http.HandlerFunc{
			"create": h.CreateInstance,
			"update": h.UpdateInstance,
			"test":   h.TestConnection,
		} {
			t.Run(name+" "+suffix, func(t *testing.T) {
				w := send(handle, upstream.URL+suffix)

				require.Equal(t, http.StatusBadRequest, w.Code, w.Body.String())
				require.Contains(t, w.Body.String(), baseURLQueryOrFragmentMessage)
			})
		}
	}
	require.Zero(t, requests.Load())
	instances, err := store.List(t.Context())
	require.NoError(t, err)
	require.Len(t, instances, 1)
	require.Equal(t, "http://sonarr.test", instances[0].BaseURL)

	w := send(h.TestConnection, upstream.URL)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	require.JSONEq(t, `{"success":false,"error":"unexpected status 418"}`, w.Body.String())
	require.EqualValues(t, 1, requests.Load())
}
