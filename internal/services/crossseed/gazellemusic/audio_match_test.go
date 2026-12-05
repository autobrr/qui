// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package gazellemusic

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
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

	t.Run("RED missing-ID HTTP 400 skips candidate and continues", func(t *testing.T) {
		var detailCalls atomic.Int32
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			q := r.URL.Query()
			switch q.Get("action") {
			case "browse":
				_, _ = w.Write([]byte(`{"status":"success","response":{"results":[{"groupId":70,"groupName":"Album","torrents":[{"torrentId":10,"size":1000100,"format":"FLAC","fileCount":2},{"torrentId":11,"size":1000200,"format":"FLAC","fileCount":2}]}]}}`))
			case "torrent":
				detailCalls.Add(1)
				if q.Get("id") == "10" {
					w.WriteHeader(http.StatusBadRequest)
					_, _ = w.Write([]byte(`{"status":"failure","error":"bad id parameter"}`))
					return
				}
				_, _ = w.Write([]byte(`{"status":"success","response":{"group":{"id":70,"name":"Album"},"torrent":{"id":11,"size":1000200,"format":"FLAC","filePath":"Album","fileList":"01 - Track.flac{{{1000000}}}|||album.log{{{200}}}"}}}`))
			}
		}))
		t.Cleanup(server.Close)

		client := fakeSiteClient(t, "redacted.sh", server.URL)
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

	t.Run("stops immediately on rate-limit refusal during detail call", func(t *testing.T) {
		var detailCalls atomic.Int32
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Query().Get("action") {
			case "browse":
				_, _ = w.Write([]byte(`{"status":"success","response":{"results":[{"groupId":71,"groupName":"Album","torrents":[{"torrentId":20,"size":1000100,"format":"FLAC"},{"torrentId":21,"size":1000200,"format":"FLAC"}]}]}}`))
			case "torrent":
				detailCalls.Add(1)
				w.WriteHeader(http.StatusTooManyRequests)
				_, _ = w.Write([]byte(`{"status":"failure","error":"rate limit exceeded"}`))
			}
		}))
		t.Cleanup(server.Close)

		client := fakeSiteClient(t, "redacted.sh", server.URL)
		match, err := FindMatch(t.Context(), client, nil, map[string]int64{"Album/01 - Track.flac": 1_000_000}, 1_000_000, FindOptions{})
		if match != nil || err == nil || !IsRateLimited(err) {
			t.Fatalf("match=%+v err=%v", match, err)
		}
		if detailCalls.Load() != 1 {
			t.Fatalf("detailCalls=%d, want 1", detailCalls.Load())
		}
	})

	t.Run("rejects compressed tar archive extra and malformed fileList", func(t *testing.T) {
		localAlbum := map[string]int64{
			"Album/01 - Track One.flac": 600_000,
			"Album/02 - Track Two.flac": 400_000,
		}
		for _, tc := range []struct {
			name     string
			size     int64
			fileList string
		}{
			{"unmatched compressed tar archive extra", 1_000_500, "01 - Track One.flac{{{600000}}}|||02 - Track Two.flac{{{400000}}}|||scans.tgz{{{500}}}"},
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
}
