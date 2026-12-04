// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package jackett

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

const streamStubCaps = `<?xml version="1.0" encoding="UTF-8"?><caps><limits default="100" max="100"/>` +
	`<searching><search available="yes" supportedParams="q"/><movie-search available="yes" supportedParams="q"/></searching><categories><category id="2000" name="Movies"/></categories></caps>`

func streamStubIndexer(t *testing.T, title string, status int) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("t") == "caps" {
			_, _ = w.Write([]byte(streamStubCaps))
			return
		}
		if status != http.StatusOK {
			w.WriteHeader(status)
			return
		}
		_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>stub</title>` +
			`<item><title>` + title + `</title><guid>` + title + `</guid><link>http://` + r.Host + `/dl/1</link>` +
			`<pubDate>Tue, 24 Nov 2026 08:00:00 +0000</pubDate><size>100</size><category>2000</category></item></channel></rss>`))
	}))
	t.Cleanup(srv.Close)
	return srv
}

type streamedResults struct {
	indexerIDs []int
	titles     []string
}

func TestSearchOnResultsSendsCachedIndexersFirstThenEachAnsweringIndexer(t *testing.T) {
	answering := streamStubIndexer(t, "Live.Movie.2025.1080p-GRP", http.StatusOK)
	failing := streamStubIndexer(t, "", http.StatusInternalServerError)
	store := &mockTorznabIndexerStore{indexers: []*models.TorznabIndexer{
		{ID: 1, Name: "Cached", Enabled: true, Backend: models.TorznabBackendJackett, BaseURL: "http://cached.example.invalid", IndexerID: "cached"},
		{ID: 2, Name: "Answering", Enabled: true, Backend: models.TorznabBackendJackett, BaseURL: answering.URL, IndexerID: "answering"},
		{ID: 3, Name: "Failing", Enabled: true, Backend: models.TorznabBackendJackett, BaseURL: failing.URL, IndexerID: "failing"},
	}}
	s := NewService(store)
	t.Cleanup(s.searchScheduler.Stop)
	s.searchCacheEnabled = true
	s.searchCacheTTL = time.Hour

	cached, err := json.Marshal(&SearchResponse{Results: []SearchResult{{Title: "Cached.Movie.2025.1080p-GRP", IndexerID: 1, Indexer: "Cached", GUID: "cached-1"}}, Total: 1})
	require.NoError(t, err)
	s.searchCache = &fakeSearchCache{
		fetchFn: func(context.Context, string) (*models.TorznabSearchCacheEntry, bool, error) {
			now := time.Now()
			return &models.TorznabSearchCacheEntry{
				ID: 1, CacheKey: "cache-key", Scope: searchCacheScopeGeneral, Query: "movie 2025",
				IndexerIDs: []int{1}, RequestFingerprint: "fp", ResponseData: cached, TotalResults: 1,
				CachedAt: now.Add(-time.Minute), LastUsedAt: now.Add(-time.Minute), ExpiresAt: now.Add(time.Hour),
			}, true, nil
		},
	}

	var (
		mu       sync.Mutex
		streamed []streamedResults
	)
	done := make(chan *SearchResponse, 1)
	req := &TorznabSearchRequest{
		Query:      "movie 2025",
		Categories: []int{CategoryMovies},
		OnResults: func(indexerIDs []int, results []SearchResult) {
			titles := make([]string, 0, len(results))
			for _, r := range results {
				titles = append(titles, r.Title)
			}
			mu.Lock()
			streamed = append(streamed, streamedResults{indexerIDs: indexerIDs, titles: titles})
			mu.Unlock()
		},
		OnAllComplete: func(resp *SearchResponse, err error) {
			require.NoError(t, err)
			done <- resp
		},
	}
	require.NoError(t, s.SearchGeneric(t.Context(), req))

	var resp *SearchResponse
	select {
	case resp = <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("search did not complete")
	}
	require.Len(t, resp.Results, 2)

	mu.Lock()
	defer mu.Unlock()
	require.Equal(t, []streamedResults{
		{indexerIDs: []int{1}, titles: []string{"Cached.Movie.2025.1080p-GRP"}},
		{indexerIDs: []int{2}, titles: []string{"Live.Movie.2025.1080p-GRP"}},
	}, streamed)
}
