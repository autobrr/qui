// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"bytes"
	"encoding/json/v2"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	internalqbittorrent "github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestAddRSSFeedFailureHidesTheFeedKey(t *testing.T) {
	const key = "fedcba9876543210fedcba9876543210"
	logs := &lockedLog{}
	origLogger := log.Logger
	log.Logger = zerolog.New(logs).Level(zerolog.ErrorLevel)
	t.Cleanup(func() { log.Logger = origLogger })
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

	for _, feedURL := range []string{
		"https://tracker.example.invalid/rss.php?passkey=" + key,
		`https://tracker.example.invalid/rss.php?category=TV\HD&passkey=` + key,
		`https://tracker.example.invalid/rss.php?x=\&passkey=` + key,
	} {
		for _, folder := range []string{"", "Shows"} {
			name := fmt.Sprintf("%s in %q", feedURL, folder)
			before := len(logs.String())
			body, err := json.Marshal(map[string]string{"url": feedURL, "path": folder})
			require.NoError(t, err)
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), http.MethodPost, fmt.Sprintf("/api/instances/%d/rss/feeds", instance.ID), bytes.NewReader(body)))

			require.Equal(t, http.StatusInternalServerError, rec.Code, rec.Body.String())
			lines := logs.String()[before:]
			require.Contains(t, lines, "failed to add RSS feed", name)
			assert.NotContains(t, lines, key, name)
			assert.NotContains(t, rec.Body.String(), key, name)
		}
	}
}
