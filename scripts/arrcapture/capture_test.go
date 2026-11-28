// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"bytes"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

type httpAPI struct {
	base string
}

func (h httpAPI) do(method, path string, query url.Values, body []byte) (int, []byte, error) {
	target, err := url.Parse(h.base)
	if err != nil {
		return 0, nil, err
	}
	target.Path, target.RawQuery = path, query.Encode()
	req, err := http.NewRequest(method, target.String(), bytes.NewReader(body))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("X-Api-Key", apiKey)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(resp.Body)
	return resp.StatusCode, data, err
}

type fakeApp struct {
	t     *testing.T
	mu    sync.Mutex
	added []map[string]jsontext.Value
	serve func(r *http.Request, body []byte) (string, bool)
}

func (f *fakeApp) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("X-Api-Key") != apiKey {
		http.Error(w, "no API key", http.StatusUnauthorized)
		return
	}
	body, err := io.ReadAll(r.Body)
	if err != nil {
		f.t.Error(err)
	}
	if r.Method == http.MethodPost {
		var resource map[string]jsontext.Value
		if err := json.Unmarshal(body, &resource); err != nil {
			f.t.Errorf("POST %s: %v", r.URL, err)
		}
		f.mu.Lock()
		f.added = append(f.added, resource)
		f.mu.Unlock()
	}
	reply, ok := f.serve(r, body)
	if !ok {
		f.t.Errorf("the capture made a call that the fake does not know: %s %s", r.Method, r.URL)
		http.NotFound(w, r)
		return
	}
	fmt.Fprint(w, reply)
}

func startFake(t *testing.T, serve func(r *http.Request, body []byte) (string, bool)) (*fakeApp, api) {
	t.Helper()
	f := &fakeApp{t: t, serve: serve}
	server := httptest.NewServer(f)
	t.Cleanup(server.Close)
	return f, httpAPI{base: server.URL}
}

type fakeRoutes map[string]func(q url.Values) string

func (routes fakeRoutes) serve(r *http.Request, _ []byte) (string, bool) {
	route, ok := routes[r.Method+" "+r.URL.Path]
	if !ok {
		return "", false
	}
	return route(r.URL.Query()), true
}

func fixed(reply string) func(url.Values) string {
	return func(url.Values) string { return reply }
}

func counter(format string) func(url.Values) string {
	var mu sync.Mutex
	n := 0
	return func(url.Values) string {
		mu.Lock()
		defer mu.Unlock()
		n++
		return fmt.Sprintf(format, n)
	}
}

func fakeSonarr(now string) fakeRoutes {
	return fakeRoutes{
		"GET /api/v3/qualityprofile": fixed(`[{"id":4,"name":"Any"}]`),
		"POST /api/v3/rootfolder":    fixed(`{"id":1,"path":"/data/tv"}`),
		"GET /api/v3/series/lookup": func(q url.Values) string {
			if id, ok := strings.CutPrefix(q.Get("term"), "tvdb:"); ok {
				return `[{"title":"Series ` + id + `","tvdbId":` + id + `,"monitored":true},{"title":"Other","tvdbId":1}]`
			}
			return `[{"title":"` + q.Get("term") + `","tvdbId":81189,"id":1}]`
		},
		"POST /api/v3/series": counter(`{"id":%d}`),
		"GET /api/v3/episode": func(q url.Values) string {
			return `[{"id":10,"seriesId":` + q.Get("seriesId") + `,"seasonNumber":` + q.Get("seasonNumber") + `,"episodeNumber":1}]`
		},
		"GET /api/v3/command":       fixed(`[{"name":"RefreshSeries","status":"completed"}]`),
		"GET /api/v3/system/status": fixed(`{"appName":"Sonarr","version":"4.0.20.3014","startTime":"` + now + `"}`),
		"GET /api/v3/parse": func(q url.Values) string {
			return `{"title":"` + q.Get("title") + `","series":{"id":1,"tvdbId":81189}}`
		},
		"GET /api/v3/series/1": fixed(`{"id":1,"tvdbId":81189,"added":"` + now + `"}`),
		"GET /api/v3/series/2": fixed(`{"id":2,"tvdbId":76885,"added":"` + now + `"}`),
	}
}

func fakeRadarr(now string) fakeRoutes {
	return fakeRoutes{
		"GET /api/v3/qualityprofile": fixed(`[{"id":7,"name":"Any"}]`),
		"POST /api/v3/rootfolder":    fixed(`{"id":1,"path":"/data/movies"}`),
		"GET /api/v3/movie/lookup/tmdb": func(q url.Values) string {
			return `{"title":"Movie ` + q.Get("tmdbId") + `","tmdbId":` + q.Get("tmdbId") + `,"monitored":true}`
		},
		"POST /api/v3/movie":        counter(`{"id":%d}`),
		"GET /api/v3/command":       fixed(`[]`),
		"GET /api/v3/system/status": fixed(`{"appName":"Radarr","startTime":"` + now + `"}`),
		"GET /api/v3/parse": func(q url.Values) string {
			return `{"title":"` + q.Get("title") + `","movie":{"id":1,"tmdbId":603}}`
		},
		"GET /api/v3/movie/lookup": func(q url.Values) string { return `[{"title":"` + q.Get("term") + `","tmdbId":603}]` },
		"GET /api/v3/movie/1":      fixed(`{"id":1,"tmdbId":603,"added":"` + now + `"}`),
		"GET /api/v3/movie/2":      fixed(`{"id":2,"tmdbId":27205,"added":"` + now + `"}`),
	}
}

func fakeProwlarr(t *testing.T, now string) fakeRoutes {
	torznab := httptest.NewServer(torznabHandler())
	t.Cleanup(torznab.Close)
	key := 0
	newznab := func(q url.Values) string {
		resp, err := http.Get(torznab.URL + "/api?" + q.Encode())
		if err != nil {
			t.Error(err)
			return ""
		}
		defer resp.Body.Close()
		body, err := io.ReadAll(resp.Body)
		if err != nil {
			t.Error(err)
		}
		key++
		return strings.ReplaceAll(string(body), torznab.URL+"/download/",
			fmt.Sprintf("http://localhost:9696/1/download?apikey=%s&amp;link=KEY%d&amp;file=", apiKey, key))
	}
	return fakeRoutes{
		"GET /api/v1/appprofile": fixed(`[{"id":3,"name":"Standard"}]`),
		"GET /api/v1/indexer/schema": fixed(`[{"implementation":"Newznab","fields":[]},` +
			`{"implementation":"Torznab","name":"","fields":[{"name":"baseUrl"},{"name":"apiPath","value":"/api"},{"name":"apiKey"},{"name":"minimumSeeders","value":1}]}]`),
		"POST /api/v1/indexer":          fixed(`{"id":1}`),
		"GET /api/v1/indexer":           fixed(`[{"id":1,"name":"Capture Torznab","protocol":"torrent","added":"` + now + `"}]`),
		"GET /api/v1/indexer/1":         fixed(`{"id":1,"name":"Capture Torznab","added":"` + now + `"}`),
		"GET /api/v1/indexer/1/newznab": newznab,
	}
}

func TestCaptureSavesEachCallOfQui(t *testing.T) {
	now := time.Now().UTC().Format(time.RFC3339Nano)
	tests := []struct {
		name      string
		routes    func(t *testing.T) fakeRoutes
		capture   func(a api) ([]reply, error)
		wantFiles []string
	}{
		{
			name:    "sonarr",
			routes:  func(*testing.T) fakeRoutes { return fakeSonarr(now) },
			capture: func(a api) ([]reply, error) { return captureArr(a, sonarrLibrary) },
			wantFiles: []string{
				"episode/1-1.json", "episode/2-1.json",
				"parse/Breaking.Bad.S01.1080p.BluRay.x264-CAPTURE.json",
				"parse/Breaking.Bad.S01E01.1080p.BluRay.x264-CAPTURE.json",
				"parse/[CAPTURE] Cowboy Bebop - 05 [1080p].json",
				"series-lookup/Breaking Bad.json", "series-lookup/Cowboy Bebop.json",
				"series/1.json", "series/2.json", "status.json",
			},
		},
		{
			name:    "radarr",
			routes:  func(*testing.T) fakeRoutes { return fakeRadarr(now) },
			capture: func(a api) ([]reply, error) { return captureArr(a, radarrLibrary) },
			wantFiles: []string{
				"movie-lookup/Inception.json", "movie-lookup/The Matrix.json", "movie/1.json", "movie/2.json",
				"parse/Inception.2010.2160p.UHD.BluRay.x265-CAPTURE.json",
				"parse/The.Matrix.1999.1080p.BluRay.x264-CAPTURE.json", "status.json",
			},
		},
		{
			name:      "prowlarr",
			routes:    func(t *testing.T) fakeRoutes { return fakeProwlarr(t, now) },
			capture:   func(a api) ([]reply, error) { return captureProwlarr(a, "http://torznab:9117") },
			wantFiles: []string{"indexer/1.json", "indexers.json", "newznab/1/caps.xml", "newznab/1/search.xml"},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			fake, a := startFake(t, tc.routes(t).serve)
			replies, err := tc.capture(a)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := save(dir, build{channel: develop, version: "1.0.0.1"}, replies, time.Now()); err != nil {
				t.Fatal(err)
			}
			if got := savedFiles(t, filepath.Join(dir, "1.0.0.1")); !slices.Equal(got, tc.wantFiles) {
				t.Fatalf("saved files\n got %q\nwant %q", got, tc.wantFiles)
			}
			for _, file := range tc.wantFiles {
				data, err := os.ReadFile(filepath.Join(dir, "1.0.0.1", file))
				if err != nil {
					t.Fatal(err)
				}
				if strings.Contains(string(data), now) || strings.Contains(string(data), "link=KEY") {
					t.Errorf("%s keeps a value of the run:\n%s", file, data)
				}
			}
			for _, added := range fake.added {
				if _, ok := added["qualityProfileId"]; ok && added["title"] == nil {
					t.Errorf("the capture added a resource without the fields of its lookup: %s", added)
				}
				for key, want := range map[string]string{"monitored": "false", "enable": "true"} {
					if got, ok := added[key]; ok && string(got) != want {
						t.Errorf("the capture added %s with %s=%s", added, key, got)
					}
				}
			}
		})
	}
}

func savedFiles(t *testing.T, dir string) []string {
	t.Helper()
	var files []string
	err := filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		rel, err := filepath.Rel(dir, path)
		files = append(files, filepath.ToSlash(rel))
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	slices.Sort(files)
	return files
}

func TestSaveKeepsEachStableBuildAndOnlyTheNewestDevelopBuild(t *testing.T) {
	start := time.Now()
	status := func(version string) []reply {
		return []reply{
			{file: "status.json", body: []byte(`{"version":"` + version + `"}`)},
			{file: "parse/A.json", body: []byte(`{"id":1}`)},
		}
	}
	tests := []struct {
		name     string
		channel  channel
		first    string
		second   string
		wantDirs []string
		wantRow  string
		wantErr  bool
	}{
		{
			name: "stable", channel: stable, first: "4.0.9.2244", second: "4.0.10.2544",
			wantDirs: []string{"4.0.10.2544", "4.0.9.2244"},
			wantRow:  "| stable | 4.0.10.2544 | new, compared with 4.0.9.2244 | `status.json` |",
		},
		{
			name: "develop", channel: develop, first: "5.0.0.3030", second: "5.0.0.3041",
			wantDirs: []string{"5.0.0.3041"},
			wantRow:  "| develop | 5.0.0.3041 | replaces 5.0.0.3030 | `status.json` |",
		},
		{
			name: "older develop", channel: develop, first: "5.0.0.3041", second: "5.0.0.3030",
			wantDirs: []string{"5.0.0.3041"}, wantErr: true,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			if _, err := save(dir, build{channel: tc.channel, version: tc.first}, status(tc.first), start); err != nil {
				t.Fatal(err)
			}
			row, err := save(dir, build{channel: tc.channel, version: tc.second}, status(tc.second), start)
			if (err != nil) != tc.wantErr {
				t.Fatalf("save gave error %v, want an error: %t", err, tc.wantErr)
			}
			if row != tc.wantRow {
				t.Errorf("row\n got %s\nwant %s", row, tc.wantRow)
			}
			entries, err := os.ReadDir(dir)
			if err != nil {
				t.Fatal(err)
			}
			var dirs []string
			for _, e := range entries {
				dirs = append(dirs, e.Name())
			}
			if !slices.Equal(dirs, tc.wantDirs) {
				t.Errorf("folders %q, want %q", dirs, tc.wantDirs)
			}
		})
	}
}
