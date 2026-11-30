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
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

const goodIndexerBaseURL = "http://jackett.local:9117"

var unparseableBaseURLs = []string{"http://a b", "http://[::1"}

func createUnparseableSource(t *testing.T, store *models.TorznabIndexerStore, baseURL string) int {
	t.Helper()
	source, err := store.CreateWithIndexerID(t.Context(), "Old Source", baseURL, "old", "fake-source-api-key-0000", nil, nil, true, 0, 30, models.TorznabBackendJackett)
	require.NoError(t, err)
	return source.ID
}

func TestCreateIndexerRejectsUnparseableBaseURL(t *testing.T) {
	for _, baseURL := range unparseableBaseURLs {
		for _, copied := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/copied=%t", baseURL, copied), func(t *testing.T) {
				ctx := t.Context()
				store := newTorznabStore(t)
				handler := &JackettHandler{indexerStore: store}

				body := fmt.Sprintf(`{"name": "Fake", "base_url": %q, "api_key": "fake-jackett-api-key-0000", "backend": "jackett"}`, baseURL)
				if copied {
					sourceID := createUnparseableSource(t, store, baseURL)
					body = fmt.Sprintf(`{"name": "Fake", "base_url": %q, "backend": "jackett", "source_indexer_id": %d}`, goodIndexerBaseURL, sourceID)
				}
				req := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/torznab/indexers", strings.NewReader(body))
				resp := httptest.NewRecorder()
				handler.CreateIndexer(resp, req)

				require.Equal(t, http.StatusBadRequest, resp.Code, resp.Body.String())
				require.Contains(t, resp.Body.String(), invalidBaseURLMessage)
				indexers, err := store.List(ctx)
				require.NoError(t, err)
				for _, indexer := range indexers {
					require.NotEqual(t, "Fake", indexer.Name)
				}
			})
		}
	}
}

func TestUpdateIndexerRejectsUnparseableBaseURL(t *testing.T) {
	for _, baseURL := range unparseableBaseURLs {
		for _, copied := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/copied=%t", baseURL, copied), func(t *testing.T) {
				ctx := t.Context()
				store := newTorznabStore(t)
				target, err := store.CreateWithIndexerID(ctx, "Fake", goodIndexerBaseURL, "fake", "fake-jackett-api-key-0000", nil, nil, true, 0, 30, models.TorznabBackendJackett)
				require.NoError(t, err)
				handler := &JackettHandler{indexerStore: store}

				body := fmt.Sprintf(`{"name": "Fake", "base_url": %q}`, baseURL)
				if copied {
					sourceID := createUnparseableSource(t, store, baseURL)
					body = fmt.Sprintf(`{"name": "Fake", "base_url": %q, "source_indexer_id": %d}`, goodIndexerBaseURL, sourceID)
				}
				req := httptest.NewRequestWithContext(ctx, http.MethodPut, fmt.Sprintf("/api/torznab/indexers/%d", target.ID), strings.NewReader(body))
				rctx := chi.NewRouteContext()
				rctx.URLParams.Add("indexerID", strconv.Itoa(target.ID))
				req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
				resp := httptest.NewRecorder()
				handler.UpdateIndexer(resp, req)

				require.Equal(t, http.StatusBadRequest, resp.Code, resp.Body.String())
				require.Contains(t, resp.Body.String(), invalidBaseURLMessage)
				stored, err := store.Get(ctx, target.ID)
				require.NoError(t, err)
				require.Equal(t, goodIndexerBaseURL, stored.BaseURL)
			})
		}
	}
}
