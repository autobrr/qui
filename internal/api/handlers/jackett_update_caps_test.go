// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"encoding/json/v2"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/jackett"
)

func TestUpdateIndexerCapabilitiesAndCategories(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}))
	t.Cleanup(server.Close)

	for _, tc := range []struct {
		name           string
		fields         string
		wantCapability string
		wantCategory   int
		wantWarnings   []string
	}{
		{
			name:           "capabilities only",
			fields:         `"capabilities":["tv-search"]`,
			wantCapability: "tv-search",
			wantCategory:   2000,
		},
		{
			name:           "categories only",
			fields:         `"categories":[{"category_id":5000,"category_name":"TV"}]`,
			wantCapability: "search",
			wantCategory:   5000,
		},
		{
			name:           "empty lists trigger sync",
			fields:         `"capabilities":[],"categories":[]`,
			wantCapability: "search",
			wantCategory:   2000,
			wantWarnings:   []string{"Failed to fetch capabilities - sync manually later"},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := t.Context()
			store := newTorznabStore(t)
			indexer, err := store.CreateWithIndexerID(ctx, "Test Indexer", server.URL, "11", "test-key", nil, nil, true, 0, 30, models.TorznabBackendProwlarr)
			require.NoError(t, err)
			require.NoError(t, store.SetCapabilities(ctx, indexer.ID, []string{"search"}))
			require.NoError(t, store.SetCategories(ctx, indexer.ID, []models.TorznabIndexerCategory{{CategoryID: 2000, CategoryName: "Movies"}}))

			service := jackett.NewService(store)
			t.Cleanup(service.Close)
			router := chi.NewRouter()
			router.Put("/{indexerID}", NewJackettHandler(service, store).UpdateIndexer)
			body := fmt.Sprintf(`{"name":"Test Indexer","base_url":%q,%s}`, server.URL, tc.fields)
			req := httptest.NewRequestWithContext(ctx, http.MethodPut, "/"+strconv.Itoa(indexer.ID), strings.NewReader(body))
			resp := httptest.NewRecorder()
			router.ServeHTTP(resp, req)

			require.Equal(t, http.StatusOK, resp.Code, resp.Body.String())
			var got IndexerResponse
			require.NoError(t, json.Unmarshal(resp.Body.Bytes(), &got))
			require.Equal(t, tc.wantWarnings, got.Warnings)
			require.Equal(t, []string{tc.wantCapability}, got.Capabilities)
			require.Len(t, got.Categories, 1)
			require.Equal(t, tc.wantCategory, got.Categories[0].CategoryID)
		})
	}
}
