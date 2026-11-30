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
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/jackett"
)

func TestTestIndexerReadsProwlarrStatusBeforeAnUnavailableIndexer(t *testing.T) {
	till := time.Now().Add(24 * time.Hour).UTC().Truncate(time.Second)
	var (
		mu       sync.Mutex
		disabled = true
		searches int
	)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if r.URL.Path == "/api/v1/indexerstatus" {
			if disabled {
				_, _ = fmt.Fprintf(w, `[{"id":1,"indexerId":11,"disabledTill":%q}]`, till.Format(time.RFC3339))
				return
			}
			_, _ = w.Write([]byte(`[]`))
			return
		}
		searches++
		if disabled {
			w.Header().Set("Retry-After", strconv.Itoa(int(time.Until(till).Seconds())))
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		_, _ = w.Write([]byte(`<rss version="2.0"><channel><title>Synthetic</title></channel></rss>`))
	}))
	t.Cleanup(server.Close)

	store := newTorznabStore(t)
	indexer, err := store.CreateWithIndexerID(t.Context(), "Synthetic Prowlarr", server.URL, "11", "key", nil, nil, true, 0, 5, models.TorznabBackendProwlarr)
	require.NoError(t, err)
	require.NoError(t, store.SetCapabilities(t.Context(), indexer.ID, []string{"search"}))
	require.NoError(t, store.SetCategories(t.Context(), indexer.ID, []models.TorznabIndexerCategory{{CategoryID: 2000, CategoryName: "Movies"}, {CategoryID: 5000, CategoryName: "TV"}}))
	service := jackett.NewService(store)
	t.Cleanup(service.Close)
	handler := NewJackettHandler(service, store)

	test := func() *httptest.ResponseRecorder {
		req := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/torznab/indexers/1/test", nil)
		rctx := chi.NewRouteContext()
		rctx.URLParams.Add("indexerID", strconv.Itoa(indexer.ID))
		req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
		recorder := httptest.NewRecorder()
		handler.TestIndexer(recorder, req)
		return recorder
	}
	wantMessage := "Unavailable in Prowlarr until " + till.In(time.Local).Format(time.RFC3339) + ". Fix it in Prowlarr, then press Test there."

	for range 2 {
		recorder := test()
		assert.Equal(t, http.StatusTooManyRequests, recorder.Code)
		assert.Contains(t, recorder.Body.String(), wantMessage)
		stored, err := store.Get(t.Context(), indexer.ID)
		require.NoError(t, err)
		require.NotNil(t, stored.LastTestError)
		assert.Equal(t, wantMessage, *stored.LastTestError)
	}
	mu.Lock()
	assert.Equal(t, 1, searches, "Test in qui searched an indexer that is still Unavailable in Prowlarr")
	disabled = false
	mu.Unlock()

	recorder := test()
	require.Equal(t, http.StatusOK, recorder.Code, recorder.Body.String())
	stored, err := store.Get(t.Context(), indexer.ID)
	require.NoError(t, err)
	assert.Equal(t, "ok", stored.LastTestStatus)
}

func TestEditOrDeleteDropsUnavailableInProwlarr(t *testing.T) {
	till := time.Now().Add(24 * time.Hour).UTC().Truncate(time.Second)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/indexerstatus" {
			_, _ = fmt.Fprintf(w, `[{"id":1,"indexerId":11,"disabledTill":%q}]`, till.Format(time.RFC3339))
			return
		}
		w.Header().Set("Retry-After", "60")
		w.WriteHeader(http.StatusTooManyRequests)
	}))
	t.Cleanup(server.Close)

	tests := []struct {
		name string
		call func(handler *JackettHandler, w http.ResponseWriter, r *http.Request)
		body string
	}{
		{name: "edit", call: (*JackettHandler).UpdateIndexer, body: `{"name":"Synthetic Prowlarr","base_url":"` + server.URL + `","indexer_id":"12","capabilities":["search"],"categories":[{"category_id":2000,"category_name":"Movies"}]}`},
		{name: "delete", call: (*JackettHandler).DeleteIndexer},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			store := newTorznabStore(t)
			indexer, err := store.CreateWithIndexerID(t.Context(), "Synthetic Prowlarr", server.URL, "11", "key", nil, nil, true, 0, 5, models.TorznabBackendProwlarr)
			require.NoError(t, err)
			require.NoError(t, store.SetCapabilities(t.Context(), indexer.ID, []string{"search"}))
			require.NoError(t, store.SetCategories(t.Context(), indexer.ID, []models.TorznabIndexerCategory{{CategoryID: 2000, CategoryName: "Movies"}}))
			service := jackett.NewService(store)
			t.Cleanup(service.Close)
			handler := NewJackettHandler(service, store)

			unavailable := func() bool {
				status, err := service.GetActivityStatus(t.Context())
				require.NoError(t, err)
				for _, row := range status.CooldownIndexers {
					if row.IndexerID == indexer.ID && row.Kind == jackett.WaitProwlarrUnavailable {
						return true
					}
				}
				return false
			}
			_, err = service.SyncIndexerCaps(t.Context(), indexer.ID)
			require.Error(t, err)
			require.True(t, unavailable())

			req := httptest.NewRequestWithContext(t.Context(), http.MethodPut, "/api/torznab/indexers/1", strings.NewReader(tt.body))
			rctx := chi.NewRouteContext()
			rctx.URLParams.Add("indexerID", strconv.Itoa(indexer.ID))
			req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
			recorder := httptest.NewRecorder()
			tt.call(handler, recorder, req)
			require.Less(t, recorder.Code, 300, recorder.Body.String())
			assert.False(t, unavailable(), "the indexer kept the Unavailable in Prowlarr state of its old settings")
		})
	}
}
