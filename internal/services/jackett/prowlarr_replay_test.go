// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package jackett

import (
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/arrreplay"
	"github.com/autobrr/qui/pkg/prowlarr"
	"github.com/autobrr/qui/pkg/releases"
)

const savedIndexerID = 1

func prowlarrReplayFile(r *http.Request) string {
	path := strings.TrimPrefix(r.URL.Path, "/api/v1/")
	if indexer, ok := strings.CutSuffix(path, "/newznab"); ok {
		return strings.Replace(indexer, "indexer", "newznab", 1) + "/" + r.URL.Query().Get("t") + ".xml"
	}
	if path == "indexer" {
		return "indexers.json"
	}
	return path + ".json"
}

func TestSavedProwlarrIndexerRepliesListTheTorznabIndexer(t *testing.T) {
	for _, c := range arrreplay.Saved(t, "prowlarr") {
		t.Run(c.Name, func(t *testing.T) {
			client := prowlarr.NewClient(prowlarr.Config{Host: arrreplay.Serve(t, c, prowlarrReplayFile), APIKey: "key"})
			indexers, err := client.GetIndexers(t.Context())
			if err != nil {
				t.Fatalf("GetIndexers: %v", err)
			}
			if len(indexers) != 1 {
				t.Fatalf("GetIndexers gave %d indexers, want 1", len(indexers))
			}
			indexer := indexers[0]
			arrreplay.Check(t, "id", indexer.ID, savedIndexerID)
			arrreplay.Check(t, "name", indexer.Name, "Capture Torznab")
			arrreplay.Check(t, "protocol", indexer.Protocol, "torrent")
			arrreplay.Check(t, "enable", indexer.Enable, true)
			arrreplay.Check(t, "implementation", indexer.Implementation, "Torznab")

			detail, err := client.GetIndexer(t.Context(), savedIndexerID)
			if err != nil {
				t.Fatalf("GetIndexer: %v", err)
			}
			arrreplay.Check(t, "id", detail.ID, savedIndexerID)
			arrreplay.Check(t, "name", detail.Name, "Capture Torznab")
			arrreplay.Check(t, "fields[baseUrl] domain", prowlarr.ExtractDomainFromIndexerFields(detail.Fields), "torznab")
		})
	}
}

func TestSavedProwlarrCapsRepliesGiveTheSearchModesAndCategories(t *testing.T) {
	wantCaps := []string{
		"search", "search-q",
		"tv-search", "tv-search-q", "tv-search-season", "tv-search-ep", "tv-search-tvdbid", "tv-search-imdbid",
		"movie-search", "movie-search-q", "movie-search-imdbid", "movie-search-tmdbid",
	}
	movies, tv := 2000, 5000
	wantCategories := []models.TorznabIndexerCategory{
		{CategoryID: 2000, CategoryName: "Movies"},
		{CategoryID: 2040, CategoryName: "Movies/HD", ParentCategory: &movies},
		{CategoryID: 5000, CategoryName: "TV"},
		{CategoryID: 5040, CategoryName: "TV/HD", ParentCategory: &tv},
	}
	for _, c := range arrreplay.Saved(t, "prowlarr") {
		t.Run(c.Name, func(t *testing.T) {
			client := NewClient(arrreplay.Serve(t, c, prowlarrReplayFile), "key", nil, nil, models.TorznabBackendProwlarr, 5)
			caps, err := client.FetchCaps(t.Context(), "1")
			if err != nil {
				t.Fatalf("FetchCaps: %v", err)
			}
			for _, want := range wantCaps {
				arrreplay.Check(t, "searching "+want, slices.Contains(caps.Capabilities, want), true)
			}
			for _, want := range wantCategories {
				i := slices.IndexFunc(caps.Categories, func(got models.TorznabIndexerCategory) bool { return got.CategoryID == want.CategoryID })
				if i < 0 {
					t.Errorf("categories lack %d %s", want.CategoryID, want.CategoryName)
					continue
				}
				got := caps.Categories[i]
				arrreplay.Check(t, "category name", got.CategoryName, want.CategoryName)
				arrreplay.Check(t, "subcat of", parentOf(got), parentOf(want))
			}
			arrreplay.Check(t, "limits default", caps.LimitDefault, 100)
			arrreplay.Check(t, "limits max", caps.LimitMax, 100)
		})
	}
}

func parentOf(c models.TorznabIndexerCategory) int {
	if c.ParentCategory == nil {
		return 0
	}
	return *c.ParentCategory
}

func TestSavedProwlarrSearchRepliesGiveTheReleaseFields(t *testing.T) {
	tests := []struct {
		title          string
		category       int
		size           int64
		seeders        int
		leechers       int
		infohash       string
		downloadFactor float64
		tvdbID         string
		tmdbID         string
		imdbID         string
	}{
		{title: "Capture.Show.S01E01.1080p.WEB.H264-CAPTURE", category: 5040, size: 1234567890, seeders: 12, leechers: 3,
			infohash: "0123456789abcdef0123456789abcdef01234567", downloadFactor: 0, tvdbID: "81189"},
		{title: "Capture.Movie.1999.1080p.BluRay.x264-CAPTURE", category: 2040, size: 9876543210, seeders: 3, leechers: 1,
			infohash: "89abcdef0123456789abcdef0123456789abcdef", downloadFactor: 1, tmdbID: "603", imdbID: "133093"},
	}
	service := &Service{releaseParser: releases.NewDefaultParser()}
	for _, c := range arrreplay.Saved(t, "prowlarr") {
		t.Run(c.Name, func(t *testing.T) {
			client := NewClient(arrreplay.Serve(t, c, prowlarrReplayFile), "key", nil, nil, models.TorznabBackendProwlarr, 5)
			results, err := client.Search(t.Context(), "1", map[string]string{"t": "search", "q": "Capture"})
			if err != nil {
				t.Fatalf("Search: %v", err)
			}
			found := service.convertResults(results)
			for _, want := range tests {
				i := slices.IndexFunc(found, func(r SearchResult) bool { return r.Title == want.title })
				if i < 0 {
					t.Errorf("search gave no release titled %s", want.title)
					continue
				}
				got := found[i]
				arrreplay.Check(t, "link", strings.Contains(got.DownloadURL, "/download"), true)
				arrreplay.Check(t, "guid", got.GUID != "", true)
				arrreplay.Check(t, "size", got.Size, want.size)
				arrreplay.Check(t, "seeders", got.Seeders, want.seeders)
				arrreplay.Check(t, "peers - seeders", got.Leechers, want.leechers)
				arrreplay.Check(t, "infohash", got.InfoHashV1, want.infohash)
				arrreplay.Check(t, "downloadvolumefactor", got.DownloadVolumeFactor, want.downloadFactor)
				arrreplay.Check(t, "uploadvolumefactor", got.UploadVolumeFactor, 1.0)
				arrreplay.Check(t, "tvdbid", got.TVDbID, want.tvdbID)
				arrreplay.Check(t, "tmdbid", got.TMDbID, want.tmdbID)
				if want.imdbID != "" {
					arrreplay.Check(t, "imdb", strings.Contains(got.IMDbID, want.imdbID), true)
				}
				arrreplay.Check(t, "category", got.CategoryID, want.category)
			}
		})
	}
}
