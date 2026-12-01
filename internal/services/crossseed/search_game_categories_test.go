// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func TestSearchTorrentMatches_GameRuleAsksConsoleAndPCCategories(t *testing.T) {
	t.Parallel()

	const (
		instanceID = 1
		sourceName = "Lantern.Drift.Deluxe.Edition.NSW-GROUP"
		category   = "consoles"
	)
	sourceHash := strings.Repeat("e", 40)

	var mu sync.Mutex
	catsByIndexer := map[string][]string{}
	newIndexerServer := func(name string) *httptest.Server {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Query().Get("t") != "caps" {
				mu.Lock()
				catsByIndexer[name] = append(catsByIndexer[name], r.URL.Query().Get("cat"))
				mu.Unlock()
			}
			w.Header().Set("Content-Type", "application/xml")
			_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel></channel></rss>`))
		}))
		t.Cleanup(server.Close)
		return server
	}
	consoleServer := newIndexerServer("console")
	openServer := newIndexerServer("open")

	instance := &models.Instance{ID: instanceID, Name: "main"}
	source := qbt.Torrent{
		Hash:      sourceHash,
		Name:      sourceName,
		Category:  category,
		Size:      1000,
		TotalSize: 1000,
		Progress:  1,
	}
	settings := models.DefaultCrossSeedAutomationSettings()
	settings.CategoryMappingRules = []models.CategoryMappingRule{{Categories: []string{category}, ContentType: "game"}}

	svc := testService(t, Parts{
		Instances: &fakeInstanceStore{instances: map[int]*models.Instance{instanceID: instance}},
		Torznab: newJackettServiceWithIndexers([]*models.TorznabIndexer{
			{
				ID:             1,
				Name:           "Console Indexer",
				BaseURL:        consoleServer.URL,
				Backend:        models.TorznabBackendNative,
				TimeoutSeconds: 5,
				Enabled:        true,
				Capabilities:   []string{"search"},
				Categories: []models.TorznabIndexerCategory{
					{IndexerID: 1, CategoryID: 1000, CategoryName: "Console"},
					{IndexerID: 1, CategoryID: 1030, CategoryName: "Console/Other", ParentCategory: new(1000)},
				},
			},
			{
				ID:             2,
				Name:           "Open Indexer",
				BaseURL:        openServer.URL,
				Backend:        models.TorznabBackendNative,
				TimeoutSeconds: 5,
				Enabled:        true,
			},
		}),
		Sync: newFakeSyncManager(instance, []qbt.Torrent{source}, map[string]qbt.TorrentFiles{
			sourceHash: {{Name: sourceName + "/game.nsp", Size: 1000}},
		}),
	})
	svc.settingsSource = fixedSettings{settings: settings}

	_, err := svc.SearchTorrentMatches(t.Context(), instanceID, mustParseHash(t, sourceHash), TorrentSearchOptions{})
	require.NoError(t, err)

	mu.Lock()
	defer mu.Unlock()
	require.Equal(t, []string{"1000"}, catsByIndexer["console"], "an indexer with only Console categories must be searched for a game")
	require.Equal(t, []string{"1000,4000"}, catsByIndexer["open"], "a game search must ask the Console and PC categories")
}
