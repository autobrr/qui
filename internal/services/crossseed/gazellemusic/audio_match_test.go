// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package gazellemusic

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

func TestFindMatchAudioTracksFallback(t *testing.T) {
	t.Run("target has extra and differing sidecars with OPS detail omitting infoHash", func(t *testing.T) {
		var detailCalls atomic.Int32
		var downloadCalls atomic.Int32
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			q := r.URL.Query()
			switch q.Get("action") {
			case "browse":
				_, _ = w.Write([]byte(`{"status":"success","response":{"results":[{"groupId":42,"groupName":"Mira Calder - Quiet Skies","torrents":[{"torrentId":700,"size":3002500,"format":"FLAC","fileCount":6}]}]}}`))
			case "torrent":
				if q.Get("id") != "700" {
					t.Errorf("unexpected torrent query: %s", r.URL.RawQuery)
					return
				}
				detailCalls.Add(1)
				_, _ = w.Write([]byte(`{"status":"success","response":{"group":{"id":42,"name":"Mira Calder - Quiet Skies"},"torrent":{"id":700,"size":3002500,"format":"FLAC","filePath":"Mira Calder - Quiet Skies (2020) [OPS FLAC]","fileList":"01 - Dawn.flac{{{1000000}}}|||02 - Noon.flac{{{1000000}}}|||03 - Dusk.flac{{{1000000}}}|||cover.jpg{{{1500}}}|||album.log{{{600}}}|||album.cue{{{400}}}"}}}`))
			case "download":
				downloadCalls.Add(1)
			default:
				t.Errorf("unexpected action: %s", r.URL.RawQuery)
			}
		}))
		t.Cleanup(server.Close)

		client := fakeSiteClient(t, "orpheus.network", server.URL)
		localFiles := map[string]int64{
			"Mira Calder - Quiet Skies [RED]/01 - Dawn.flac": 1_000_000,
			"Mira Calder - Quiet Skies [RED]/02 - Noon.flac": 1_000_000,
			"Mira Calder - Quiet Skies [RED]/03 - Dusk.flac": 1_000_000,
			"Mira Calder - Quiet Skies [RED]/cover.jpg":      500,
		}
		match, err := FindMatch(t.Context(), client, nil, localFiles, 3_000_500, FindOptions{MaxAutoResumeBytes: 50 << 20})
		if err != nil {
			t.Fatalf("FindMatch: %v", err)
		}
		if match == nil || match.Kind != MatchAudio || match.TorrentID != 700 || match.Size != 3_002_500 || !match.TargetHash.IsZero() {
			t.Fatalf("unexpected match: %+v", match)
		}
		if detailCalls.Load() != 1 {
			t.Fatalf("detailCalls=%d, want 1", detailCalls.Load())
		}
		if downloadCalls.Load() != 0 {
			t.Fatalf("downloadCalls=%d, want 0", downloadCalls.Load())
		}
	})

	t.Run("local has 300MB spare booklet scans that target omits", func(t *testing.T) {
		var detailCalls atomic.Int32
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			q := r.URL.Query()
			switch q.Get("action") {
			case "browse":
				_, _ = w.Write([]byte(`{"status":"success","response":{"results":[{"groupId":50,"groupName":"Mira Calder - Scanned Edition","torrents":[{"torrentId":800,"size":30000000,"format":"FLAC","fileCount":3}]}]}}`))
			case "torrent":
				detailCalls.Add(1)
				_, _ = w.Write([]byte(`{"status":"success","response":{"group":{"id":50,"name":"Mira Calder - Scanned Edition"},"torrent":{"id":800,"size":30000000,"format":"FLAC","filePath":"Scanned Edition","fileList":"01 - One.flac{{{10000000}}}|||02 - Two.flac{{{10000000}}}|||03 - Three.flac{{{10000000}}}"}}}`))
			}
		}))
		t.Cleanup(server.Close)

		client := fakeSiteClient(t, "redacted.sh", server.URL)
		localFiles := map[string]int64{
			"Album/01 - One.flac":   10_000_000,
			"Album/02 - Two.flac":   10_000_000,
			"Album/03 - Three.flac": 10_000_000,
			"Album/Booklet.pdf":     300 << 20,
		}
		match, err := FindMatch(t.Context(), client, nil, localFiles, 30_000_000+(300<<20), FindOptions{MaxAutoResumeBytes: 50 << 20})
		if err != nil {
			t.Fatalf("FindMatch: %v", err)
		}
		if match == nil || match.Kind != MatchAudio || match.TorrentID != 800 || match.Size != 30_000_000 {
			t.Fatalf("unexpected match: %+v", match)
		}
		if detailCalls.Load() != 1 {
			t.Fatalf("detailCalls=%d, want 1", detailCalls.Load())
		}
	})

	t.Run("RED HTML entities and multi-disc subfolders", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Query().Get("action") {
			case "browse":
				_, _ = w.Write([]byte(`{"status":"success","response":{"results":[{"groupId":51,"groupName":"Caf&eacute; Live","torrents":[{"torrentId":801,"size":2000500,"format":"FLAC","fileCount":3}]}]}}`))
			case "torrent":
				_, _ = w.Write([]byte(`{"status":"success","response":{"group":{"id":51,"name":"Caf&eacute; Live"},"torrent":{"id":801,"infoHash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","size":2000500,"format":"FLAC","filePath":"Caf&#233; &amp; Co","fileList":"CD1/01 - Caf&#233;.flac{{{1000000}}}|||CD2/01 - Caf&#233;.flac{{{1000000}}}|||info.txt{{{500}}}"}}}`))
			}
		}))
		t.Cleanup(server.Close)

		client := fakeSiteClient(t, "redacted.sh", server.URL)
		localFiles := map[string]int64{
			"Local/CD1/01 - Café.flac": 1_000_000,
			"Local/CD2/01 - Café.flac": 1_000_000,
		}
		match, err := FindMatch(t.Context(), client, nil, localFiles, 2_000_000, FindOptions{})
		if err != nil {
			t.Fatalf("FindMatch: %v", err)
		}
		if match == nil || match.Kind != MatchAudio || match.TorrentID != 801 || !match.TargetHash.IsZero() {
			t.Fatalf("unexpected match: %+v", match)
		}
	})

	t.Run("prefilter skips conflicting format and out-of-window, ranks by total delta then fileCount, caps at 2", func(t *testing.T) {
		var mu sync.Mutex
		var queriedIDs []string
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			q := r.URL.Query()
			switch q.Get("action") {
			case "browse":
				_, _ = w.Write([]byte(`{"status":"success","response":{"results":[{"groupId":60,"groupName":"Album","torrents":[` +
					`{"torrentId":1,"size":1000500,"format":"MP3","fileCount":2},` +
					`{"torrentId":2,"size":999999,"format":"FLAC","fileCount":2},` +
					`{"torrentId":3,"size":2000000,"format":"FLAC","fileCount":2},` +
					`{"torrentId":4,"size":1001000,"format":"FLAC","fileCount":10},` +
					`{"torrentId":5,"size":1000200,"format":"FLAC","fileCount":8},` +
					`{"torrentId":6,"size":1000200,"format":"FLAC","fileCount":3},` +
					`{"torrentId":7,"size":1000300,"format":"FLAC","fileCount":2},` +
					`{"torrentId":8,"size":1000400,"format":"","fileCount":2}` +
					`]}]}}`))
			case "torrent":
				id := q.Get("id")
				mu.Lock()
				queriedIDs = append(queriedIDs, id)
				mu.Unlock()
				_, _ = fmt.Fprintf(w, `{"status":"success","response":{"group":{"id":60,"name":"Album"},"torrent":{"id":%s,"size":1000200,"filePath":"Album","fileList":"01 - Wrong.flac{{{1000200}}}"}}}`, id)
			}
		}))
		t.Cleanup(server.Close)

		client := fakeSiteClient(t, "orpheus.network", server.URL)
		localFiles := map[string]int64{
			"Album/01 - Track.flac": 1_000_000,
			"Album/cover.jpg":       100,
		}
		match, err := FindMatch(t.Context(), client, nil, localFiles, 1_000_100, FindOptions{})
		if err != nil || match != nil {
			t.Fatalf("match=%+v err=%v, want nil, nil", match, err)
		}
		if want := []string{"6", "5"}; !slices.Equal(queriedIDs, want) {
			t.Fatalf("queriedIDs=%v, want %v", queriedIDs, want)
		}
	})

	t.Run("missing-ID errors skip candidate and continue", func(t *testing.T) {
		for _, tc := range []struct {
			name   string
			host   string
			status int
			body   string
		}{
			{"RED HTTP 400 bad id parameter", "redacted.sh", http.StatusBadRequest, `{"status":"failure","error":"bad id parameter"}`},
			{"OPS HTTP 200 bad parameters", "orpheus.network", http.StatusOK, `{"status":"failure","error":"bad parameters"}`},
		} {
			t.Run(tc.name, func(t *testing.T) {
				var detailCalls atomic.Int32
				server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					q := r.URL.Query()
					switch q.Get("action") {
					case "browse":
						_, _ = w.Write([]byte(`{"status":"success","response":{"results":[{"groupId":70,"groupName":"Album","torrents":[{"torrentId":10,"size":1000100,"format":"FLAC","fileCount":2},{"torrentId":11,"size":1000200,"format":"FLAC","fileCount":2}]}]}}`))
					case "torrent":
						detailCalls.Add(1)
						if q.Get("id") == "10" {
							w.WriteHeader(tc.status)
							_, _ = w.Write([]byte(tc.body))
							return
						}
						_, _ = w.Write([]byte(`{"status":"success","response":{"group":{"id":70,"name":"Album"},"torrent":{"id":11,"size":1000200,"format":"FLAC","filePath":"Album","fileList":"01 - Track.flac{{{1000000}}}|||album.log{{{200}}}"}}}`))
					}
				}))
				t.Cleanup(server.Close)

				client := fakeSiteClient(t, tc.host, server.URL)
				match, err := FindMatch(t.Context(), client, nil, map[string]int64{"Album/01 - Track.flac": 1_000_000}, 1_000_000, FindOptions{})
				if err != nil {
					t.Fatalf("FindMatch: %v", err)
				}
				if match == nil || match.TorrentID != 11 || match.Kind != MatchAudio {
					t.Fatalf("unexpected match: %+v", match)
				}
				if detailCalls.Load() != 2 {
					t.Fatalf("detailCalls=%d, want 2", detailCalls.Load())
				}
			})
		}
	})

	t.Run("stops immediately on rate-limit or auth refusal during detail call", func(t *testing.T) {
		for _, tc := range []struct {
			name   string
			status int
			body   string
			check  func(error) bool
		}{
			{"rate limited", http.StatusTooManyRequests, `{"status":"failure","error":"rate limit exceeded"}`, IsRateLimited},
			{"access denied", http.StatusUnauthorized, `{"status":"failure","error":"bad credentials"}`, func(err error) bool { return strings.Contains(err.Error(), ErrAccessDenied.Error()) }},
		} {
			t.Run(tc.name, func(t *testing.T) {
				var detailCalls atomic.Int32
				server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					switch r.URL.Query().Get("action") {
					case "browse":
						_, _ = w.Write([]byte(`{"status":"success","response":{"results":[{"groupId":71,"groupName":"Album","torrents":[{"torrentId":20,"size":1000100,"format":"FLAC"},{"torrentId":21,"size":1000200,"format":"FLAC"}]}]}}`))
					case "torrent":
						detailCalls.Add(1)
						w.WriteHeader(tc.status)
						_, _ = w.Write([]byte(tc.body))
					}
				}))
				t.Cleanup(server.Close)

				client := fakeSiteClient(t, "redacted.sh", server.URL)
				match, err := FindMatch(t.Context(), client, nil, map[string]int64{"Album/01 - Track.flac": 1_000_000}, 1_000_000, FindOptions{})
				if match != nil || err == nil || !tc.check(err) {
					t.Fatalf("match=%+v err=%v", match, err)
				}
				if detailCalls.Load() != 1 {
					t.Fatalf("detailCalls=%d, want 1", detailCalls.Load())
				}
			})
		}
	})

	t.Run("rejects bonus track, missing track, mismatched audio size, video/archive extra, and malformed fileList", func(t *testing.T) {
		localAlbum := map[string]int64{
			"Album/01 - Track One.flac": 600_000,
			"Album/02 - Track Two.flac": 400_000,
		}
		for _, tc := range []struct {
			name     string
			size     int64
			fileList string
		}{
			{"extra bonus audio track", 1_000_500, "01 - Track One.flac{{{600000}}}|||02 - Track Two.flac{{{400000}}}|||03 - Bonus.flac{{{500}}}"},
			{"missing audio track", 1_000_500, "01 - Track One.flac{{{600000}}}|||cover.jpg{{{400500}}}"},
			{"mismatched audio track size", 1_000_100, "01 - Track One.flac{{{600100}}}|||02 - Track Two.flac{{{400000}}}"},
			{"unmatched video extra", 1_000_500, "01 - Track One.flac{{{600000}}}|||02 - Track Two.flac{{{400000}}}|||bonus.mkv{{{500}}}"},
			{"unmatched archive extra", 1_000_500, "01 - Track One.flac{{{600000}}}|||02 - Track Two.flac{{{400000}}}|||scans.zip{{{500}}}"},
			{"malformed fileList", 1_000_500, "01 - Track One.flac"},
		} {
			t.Run(tc.name, func(t *testing.T) {
				server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					switch r.URL.Query().Get("action") {
					case "browse":
						_, _ = fmt.Fprintf(w, `{"status":"success","response":{"results":[{"groupId":80,"groupName":"Album","torrents":[{"torrentId":30,"size":%d,"format":"FLAC"}]}]}}`, tc.size)
					case "torrent":
						_, _ = fmt.Fprintf(w, `{"status":"success","response":{"group":{"id":80,"name":"Album"},"torrent":{"id":30,"size":%d,"format":"FLAC","filePath":"Album","fileList":%q}}}`, tc.size, tc.fileList)
					}
				}))
				t.Cleanup(server.Close)

				client := fakeSiteClient(t, "orpheus.network", server.URL)
				match, err := FindMatch(t.Context(), client, nil, localAlbum, 1_000_000, FindOptions{})
				if err != nil || match != nil {
					t.Fatalf("match=%+v err=%v, want nil, nil", match, err)
				}
			})
		}
	})

	t.Run("over 20 browse results skips partial check and runs old-flag hash fallback", func(t *testing.T) {
		upload := oldFlagUpload(t, map[string]int64{"01 - Track.flac": 1_000_000})
		current, old := legacyFlagHashes(t, upload)
		var detailIDCalls atomic.Int32
		client, requests := lookupSite(t, func(action, value string) (int, string) {
			switch {
			case action == "torrent" && value == old:
				return http.StatusOK, `{"status":"success","response":{"group":{"id":3,"name":"Album"},"torrent":{"id":7,"size":1000000}}}`
			case action == "torrent" && value == current:
				return http.StatusOK, noHashMatch
			case action == "torrent":
				detailIDCalls.Add(1)
				return http.StatusInternalServerError, "unexpected id detail call"
			default:
				return http.StatusOK, browseAnswer(slices.Repeat([]int64{1_000_100}, maxSearchResults+1)...)
			}
		})

		match, err := FindMatch(t.Context(), client, upload, nil, 1_000_000, FindOptions{})
		if err != nil {
			t.Fatalf("FindMatch: %v", err)
		}
		if match == nil || match.Kind != MatchHash || match.TorrentID != 7 {
			t.Fatalf("expected old-flag hash fallback match, got %+v", match)
		}
		if detailIDCalls.Load() != 0 {
			t.Fatalf("detailIDCalls=%d, want 0", detailIDCalls.Load())
		}
		if want := []string{"torrent " + current, "browse 01 - Track", "torrent " + old}; !slices.Equal(requests(), want) {
			t.Fatalf("requests=%q, want %q", requests(), want)
		}
	})

	t.Run("books never enter partial detail-check path", func(t *testing.T) {
		var detailCalls atomic.Int32
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Query().Get("action") {
			case "browse":
				_, _ = w.Write([]byte(`{"status":"success","response":{"results":[{"groupId":90,"groupName":"Book","torrents":[{"torrentId":40,"size":1000500}]}]}}`))
			case "torrent":
				detailCalls.Add(1)
			}
		}))
		t.Cleanup(server.Close)

		client := fakeSiteClient(t, "orpheus.network", server.URL)
		match, err := FindMatch(t.Context(), client, nil, map[string]int64{"Book/Novel.epub": 1_000_000}, 1_000_000, FindOptions{})
		if err != nil || match != nil {
			t.Fatalf("match=%+v err=%v, want nil, nil", match, err)
		}
		if detailCalls.Load() != 0 {
			t.Fatalf("detailCalls=%d, want 0", detailCalls.Load())
		}
	})
}
