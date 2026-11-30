// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	internalqbittorrent "github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestAddRSSFeedFailureHidesTheFeedKey(t *testing.T) {
	const key = "fedcba9876543210fedcba9876543210"
	stub := qbtstub.New(t, t.TempDir())
	db := testdb.NewMigratedSQLite(t, t.Name())
	instanceStore, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	clientPool, err := internalqbittorrent.NewClientPool(instanceStore, models.NewInstanceErrorStore(db), time.Second)
	require.NoError(t, err)
	t.Cleanup(func() { _ = clientPool.Close() })
	instance, err := instanceStore.Create(t.Context(), "seedbox", stub.URL, "", "", nil, nil, false, new(false))
	require.NoError(t, err)

	router := chi.NewRouter()
	router.Post("/api/instances/{instanceID}/rss/feeds", NewRSSHandler(internalqbittorrent.NewSyncManager(clientPool, nil)).AddFeed)

	for _, folder := range []string{"", "Shows"} {
		logs := captureLogs(t)
		body := fmt.Sprintf(`{"url":"https://tracker.example.invalid/rss.php?passkey=%s","path":%q}`, key, folder)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), http.MethodPost, fmt.Sprintf("/api/instances/%d/rss/feeds", instance.ID), strings.NewReader(body)))

		require.Equal(t, http.StatusInternalServerError, rec.Code, rec.Body.String())
		require.Contains(t, logs.String(), "failed to add RSS feed", folder)
		assert.NotContains(t, logs.String(), key, folder)
		assert.NotContains(t, rec.Body.String(), key, folder)
	}
}
