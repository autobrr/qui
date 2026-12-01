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

	console := []models.TorznabIndexerCategory{
		{CategoryID: 1000, CategoryName: "Console"},
		{CategoryID: 1030, CategoryName: "Console/Other", ParentCategory: new(1000)},
	}
	pc := []models.TorznabIndexerCategory{{CategoryID: 4000, CategoryName: "PC"}}

	type indexer struct {
		name       string
		categories []models.TorznabIndexerCategory
		wantCat    string
	}
	tests := []struct {
		name     string
		indexers []indexer
	}{
		{
			name: "a console-only indexer and one with no stored categories",
			indexers: []indexer{
				{name: "console", categories: console, wantCat: "1000"},
				{name: "open", wantCat: "1000,4000"},
			},
		},
		{
			name: "one console-only indexer among three PC-only indexers",
			indexers: []indexer{
				{name: "console", categories: console, wantCat: "1000"},
				{name: "pc-1", categories: pc, wantCat: "4000"},
				{name: "pc-2", categories: pc, wantCat: "4000"},
				{name: "pc-3", categories: pc, wantCat: "4000"},
			},
		},
		{
			name: "one PC-only indexer among three console-only indexers",
			indexers: []indexer{
				{name: "pc", categories: pc, wantCat: "4000"},
				{name: "console-1", categories: console, wantCat: "1000"},
				{name: "console-2", categories: console, wantCat: "1000"},
				{name: "console-3", categories: console, wantCat: "1000"},
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			const (
				instanceID = 1
				sourceName = "Lantern.Drift.Deluxe.Edition.NSW-GROUP"
				category   = "consoles"
			)
			sourceHash := strings.Repeat("e", 40)

			var mu sync.Mutex
			catsByIndexer := map[string][]string{}
			torznabIndexers := make([]*models.TorznabIndexer, 0, len(tt.indexers))
			for i, idx := range tt.indexers {
				server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					if r.URL.Query().Get("t") != "caps" {
						mu.Lock()
						catsByIndexer[idx.name] = append(catsByIndexer[idx.name], r.URL.Query().Get("cat"))
						mu.Unlock()
					}
					w.Header().Set("Content-Type", "application/xml")
					_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel></channel></rss>`))
				}))
				t.Cleanup(server.Close)
				id := i + 1
				var categories []models.TorznabIndexerCategory
				for _, c := range idx.categories {
					c.IndexerID = id
					categories = append(categories, c)
				}
				torznabIndexers = append(torznabIndexers, &models.TorznabIndexer{
					ID:             id,
					Name:           idx.name,
					BaseURL:        server.URL,
					Backend:        models.TorznabBackendNative,
					TimeoutSeconds: 5,
					Enabled:        true,
					Capabilities:   []string{"search"},
					Categories:     categories,
				})
			}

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
				Torznab:   newJackettServiceWithIndexers(torznabIndexers),
				Sync: newFakeSyncManager(instance, []qbt.Torrent{source}, map[string]qbt.TorrentFiles{
					sourceHash: {{Name: sourceName + "/game.nsp", Size: 1000}},
				}),
			})
			svc.settingsSource = fixedSettings{settings: settings}

			_, err := svc.SearchTorrentMatches(t.Context(), instanceID, mustParseHash(t, sourceHash), TorrentSearchOptions{})
			require.NoError(t, err)

			mu.Lock()
			defer mu.Unlock()
			for _, idx := range tt.indexers {
				require.Equal(t, []string{idx.wantCat}, catsByIndexer[idx.name], "categories that indexer %s got", idx.name)
			}
		})
	}
}
