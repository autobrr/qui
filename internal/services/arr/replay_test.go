// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package arr

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/arrreplay"
)

func replayFile(r *http.Request) string {
	path := strings.TrimPrefix(r.URL.Path, "/api/v3/")
	q := r.URL.Query()
	switch path {
	case "system/status":
		return "status.json"
	case "parse":
		return "parse/" + q.Get("title") + ".json"
	case "series/lookup", "movie/lookup":
		return strings.Replace(path, "/", "-", 1) + "/" + q.Get("term") + ".json"
	case "episode":
		return fmt.Sprintf("episode/%s-%s.json", q.Get("seriesId"), q.Get("seasonNumber"))
	}
	return path + ".json"
}

func replayClient(t *testing.T, c arrreplay.Capture, instanceType models.ArrInstanceType) *Client {
	t.Helper()
	return NewClient(arrreplay.Serve(t, c, replayFile), "key", nil, nil, instanceType, 5)
}

func checkSet(t *testing.T, field string, set bool) {
	t.Helper()
	if !set {
		t.Errorf("%s is missing", field)
	}
}

type savedTitle struct {
	title  string
	year   int
	tvdbID int
	tmdbID int
	imdbID string
}

var (
	breakingBad = savedTitle{title: "Breaking Bad", year: 2008, tvdbID: 81189, tmdbID: 1396, imdbID: "tt0903747"}
	cowboyBebop = savedTitle{title: "Cowboy Bebop", year: 1998, tvdbID: 76885}
	theMatrix   = savedTitle{title: "The Matrix", year: 1999, tmdbID: 603, imdbID: "tt0133093"}
	inception   = savedTitle{title: "Inception", year: 2010, tmdbID: 27205, imdbID: "tt1375666"}
)

func checkIDs(t *testing.T, ids *models.ExternalIDs, want savedTitle, series bool) {
	t.Helper()
	if ids == nil {
		t.Errorf("no IDs, want the IDs of %s", want.title)
		return
	}
	if want.imdbID != "" {
		arrreplay.Check(t, "imdbId", ids.IMDbID, want.imdbID)
	} else {
		checkSet(t, "imdbId", strings.HasPrefix(ids.IMDbID, "tt"))
	}
	if want.tmdbID != 0 {
		arrreplay.Check(t, "tmdbId", ids.TMDbID, want.tmdbID)
	} else {
		checkSet(t, "tmdbId", ids.TMDbID > 0)
	}
	if series {
		arrreplay.Check(t, "tvdbId", ids.TVDbID, want.tvdbID)
		checkSet(t, "tvMazeId", ids.TVMazeID > 0)
	}
}

func TestSavedRepliesPassPing(t *testing.T) {
	for _, instanceType := range []models.ArrInstanceType{models.ArrInstanceTypeSonarr, models.ArrInstanceTypeRadarr} {
		for _, c := range arrreplay.Saved(t, string(instanceType)) {
			t.Run(c.Name, func(t *testing.T) {
				if err := replayClient(t, c, instanceType).Ping(t.Context()); err != nil {
					t.Errorf("Ping: %v", err)
				}
			})
		}
	}
}

func TestSavedSonarrParseRepliesGiveTheIDsOfTheSeries(t *testing.T) {
	tests := []struct {
		release    string
		series     savedTitle
		season     int
		episodes   int
		episodeMap *models.EpisodeMap
	}{
		{release: "Breaking.Bad.S01E01.1080p.BluRay.x264-CAPTURE", series: breakingBad, season: 1, episodes: 7},
		{release: "Breaking.Bad.S01.1080p.BluRay.x264-CAPTURE", series: breakingBad, season: 1, episodes: 7},
		{release: "[CAPTURE] Cowboy Bebop - 05 [1080p]", series: cowboyBebop, season: 1, episodes: 26,
			episodeMap: &models.EpisodeMap{Season: 1, Episode: 15, Absolute: 5}},
	}
	for _, c := range arrreplay.Saved(t, "sonarr") {
		for _, tc := range tests {
			t.Run(c.Name+"/"+tc.release, func(t *testing.T) {
				client := replayClient(t, c, models.ArrInstanceTypeSonarr)
				result, err := client.ParseTitleLookupResult(t.Context(), tc.release)
				if err != nil {
					t.Fatalf("ParseTitleLookupResult: %v", err)
				}
				if result == nil {
					t.Fatal("parse found no series")
				}
				arrreplay.Check(t, "incomplete", result.Incomplete, false)
				checkIDs(t, result.IDs, tc.series, true)
				checkSet(t, "series title", len(result.Titles) > 0 && result.Titles[0] == tc.series.title)
				if tc.episodeMap != nil {
					checkSet(t, "episodes[0].absoluteEpisodeNumber", result.EpisodeMap != nil)
					if result.EpisodeMap != nil {
						arrreplay.Check(t, "episode map", *result.EpisodeMap, *tc.episodeMap)
					}
				}

				parsed, err := client.ParseSonarrTitle(t.Context(), tc.release)
				if err != nil {
					t.Fatalf("ParseSonarrTitle: %v", err)
				}
				if parsed.Series == nil || parsed.ParsedEpisodeInfo == nil {
					t.Fatalf("parse reply has no series or parsedEpisodeInfo")
				}
				arrreplay.Check(t, "series.year", parsed.Series.Year, tc.series.year)
				if tc.episodeMap == nil {
					arrreplay.Check(t, "parsedEpisodeInfo.seasonNumber", parsed.ParsedEpisodeInfo.SeasonNumber, tc.season)
				}
				checkSet(t, "series.id", parsed.Series.ID > 0)
				episodes, err := client.GetSonarrSeasonEpisodes(t.Context(), parsed.Series.ID, tc.season)
				if err != nil {
					t.Fatalf("GetSonarrSeasonEpisodes: %v", err)
				}
				arrreplay.Check(t, "episode count", len(episodes), tc.episodes)
				for _, episode := range episodes {
					checkSet(t, "episode id", episode.ID > 0)
					arrreplay.Check(t, "episode seasonNumber", episode.SeasonNumber, tc.season)
					checkSet(t, "episode episodeNumber", episode.EpisodeNumber > 0)
					if tc.episodeMap != nil {
						checkSet(t, "episode absoluteEpisodeNumber", episode.AbsoluteEpisodeNumber != nil)
					}
				}
			})
		}
	}
}

func TestSavedRadarrParseRepliesGiveTheIDsOfTheMovie(t *testing.T) {
	tests := []struct {
		release string
		movie   savedTitle
	}{
		{release: "The.Matrix.1999.1080p.BluRay.x264-CAPTURE", movie: theMatrix},
		{release: "Inception.2010.2160p.UHD.BluRay.x265-CAPTURE", movie: inception},
	}
	for _, c := range arrreplay.Saved(t, "radarr") {
		for _, tc := range tests {
			t.Run(c.Name+"/"+tc.release, func(t *testing.T) {
				client := replayClient(t, c, models.ArrInstanceTypeRadarr)
				result, err := client.ParseTitleLookupResult(t.Context(), tc.release)
				if err != nil {
					t.Fatalf("ParseTitleLookupResult: %v", err)
				}
				if result == nil {
					t.Fatal("parse found no movie")
				}
				arrreplay.Check(t, "incomplete", result.Incomplete, false)
				checkIDs(t, result.IDs, tc.movie, false)
				checkSet(t, "movie title", len(result.Titles) > 0 && result.Titles[0] == tc.movie.title)
			})
		}
	}
}

func TestSavedLookupRepliesFindTheTitleInTheLibrary(t *testing.T) {
	tests := []struct {
		instanceType models.ArrInstanceType
		titles       []savedTitle
	}{
		{instanceType: models.ArrInstanceTypeSonarr, titles: []savedTitle{breakingBad, cowboyBebop}},
		{instanceType: models.ArrInstanceTypeRadarr, titles: []savedTitle{theMatrix, inception}},
	}
	for _, tc := range tests {
		for _, c := range arrreplay.Saved(t, string(tc.instanceType)) {
			for _, want := range tc.titles {
				t.Run(c.Name+"/"+want.title, func(t *testing.T) {
					client := replayClient(t, c, tc.instanceType)
					result, err := client.LookupByTerm(t.Context(), want.title, want.year)
					if err != nil {
						t.Fatalf("LookupByTerm: %v", err)
					}
					if result == nil {
						t.Fatalf("lookup of %q in %d found no match: check title, year, and id", want.title, want.year)
					}
					arrreplay.Check(t, "incomplete", result.Incomplete, false)
					checkIDs(t, result.IDs, want, tc.instanceType == models.ArrInstanceTypeSonarr)
					checkSet(t, "title", len(result.Titles) > 0 && result.Titles[0] == want.title)
				})
			}
		}
	}
}

func TestSavedLibraryRepliesGiveTheYear(t *testing.T) {
	for _, c := range arrreplay.Saved(t, "sonarr") {
		t.Run(c.Name, func(t *testing.T) {
			client := replayClient(t, c, models.ArrInstanceTypeSonarr)
			for id, want := range []savedTitle{breakingBad, cowboyBebop} {
				series, err := client.sonarrSeriesByID(t.Context(), id+1)
				if err != nil {
					t.Fatalf("series %d: %v", id+1, err)
				}
				arrreplay.Check(t, "series.title", series.Title, want.title)
				arrreplay.Check(t, "series.year", series.Year, want.year)
			}
		})
	}
	for _, c := range arrreplay.Saved(t, "radarr") {
		t.Run(c.Name, func(t *testing.T) {
			client := replayClient(t, c, models.ArrInstanceTypeRadarr)
			for id, want := range []savedTitle{theMatrix, inception} {
				movie, err := client.radarrMovieByID(t.Context(), id+1)
				if err != nil {
					t.Fatalf("movie %d: %v", id+1, err)
				}
				arrreplay.Check(t, "movie.title", movie.Title, want.title)
				arrreplay.Check(t, "movie.year", movie.Year, want.year)
			}
		})
	}
}
