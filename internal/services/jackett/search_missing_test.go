// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package jackett

import (
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func searchOnce(t *testing.T, indexers []*models.TorznabIndexer, cooling ...int) *SearchResponse {
	t.Helper()
	s := NewService(&mockTorznabIndexerStore{indexers: indexers})
	t.Cleanup(s.searchScheduler.Stop)
	for _, id := range cooling {
		s.slots.holdScope(id, rateLimitScopeQuery, time.Now().Add(time.Hour), WaitRateLimit)
	}
	done := make(chan *SearchResponse, 1)
	req := &TorznabSearchRequest{
		Query:      "movie 2025",
		Categories: []int{CategoryMovies},
		OnAllComplete: func(resp *SearchResponse, err error) {
			require.NoError(t, err)
			done <- resp
		},
	}
	require.NoError(t, s.SearchGeneric(t.Context(), req))
	select {
	case resp := <-done:
		return resp
	case <-time.After(10 * time.Second):
		t.Fatal("search did not complete")
		return nil
	}
}

func TestSearchNamesTheIndexersThatDidNotAnswer(t *testing.T) {
	answering := streamStubIndexer(t, "Live.Movie.2025.1080p-GRP", http.StatusOK)
	failing := streamStubIndexer(t, "", http.StatusInternalServerError)

	resp := searchOnce(t, []*models.TorznabIndexer{
		{ID: 2, Name: "Answering", Enabled: true, Backend: models.TorznabBackendJackett, BaseURL: answering.URL, IndexerID: "answering"},
		{ID: 3, Name: "Failing", Enabled: true, Backend: models.TorznabBackendJackett, BaseURL: failing.URL, IndexerID: "failing"},
	})
	require.True(t, resp.Partial)
	require.Equal(t, []int{3}, resp.MissingIndexerIDs)
	require.Len(t, resp.Results, 1)
}

func TestSearchOfIndexersThatAllAnswerNamesNoneMissing(t *testing.T) {
	first := streamStubIndexer(t, "First.Movie.2025.1080p-GRP", http.StatusOK)
	second := streamStubIndexer(t, "Second.Movie.2025.1080p-GRP", http.StatusOK)

	resp := searchOnce(t, []*models.TorznabIndexer{
		{ID: 2, Name: "First", Enabled: true, Backend: models.TorznabBackendJackett, BaseURL: first.URL, IndexerID: "first"},
		{ID: 3, Name: "Second", Enabled: true, Backend: models.TorznabBackendJackett, BaseURL: second.URL, IndexerID: "second"},
	})
	require.False(t, resp.Partial)
	require.Empty(t, resp.MissingIndexerIDs)
	require.Len(t, resp.Results, 2)
}

func TestSearchLeavesOutTheIndexersThatCannotRunItAlsoInTheirCooldown(t *testing.T) {
	answering := streamStubIndexer(t, "Live.Movie.2025.1080p-GRP", http.StatusOK)
	movies := []models.TorznabIndexerCategory{{CategoryID: CategoryMovies}}

	resp := searchOnce(t, []*models.TorznabIndexer{
		{ID: 2, Name: "Answering", Enabled: true, Backend: models.TorznabBackendJackett, BaseURL: answering.URL, IndexerID: "answering"},
		{ID: 3, Name: "TV categories", Enabled: true, Backend: models.TorznabBackendJackett, BaseURL: answering.URL, IndexerID: "tv",
			Capabilities: []string{"search", "movie-search"}, Categories: []models.TorznabIndexerCategory{{CategoryID: CategoryTV}}},
		{ID: 4, Name: "No movie search", Enabled: true, Backend: models.TorznabBackendJackett, BaseURL: answering.URL, IndexerID: "nomovies",
			Capabilities: []string{"search", "tv-search"}, Categories: movies},
		{ID: 5, Name: "Movies", Enabled: true, Backend: models.TorznabBackendJackett, BaseURL: answering.URL, IndexerID: "movies",
			Capabilities: []string{"search", "movie-search"}, Categories: movies},
	}, 3, 4, 5)
	require.Equal(t, []int{5}, resp.MissingIndexerIDs)
	require.Len(t, resp.Results, 1)
}
