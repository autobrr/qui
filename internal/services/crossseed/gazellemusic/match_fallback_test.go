// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package gazellemusic

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/autobrr/qui/internal/testutil"
)

func TestFindMatchManyEditionsInOneGroupMatchAudioOnFirstBrowse(t *testing.T) {
	var browseCalls, detailCalls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Query().Get("action") {
		case "browse":
			browseCalls.Add(1)
			torrents := make([]string, maxSearchGroups+5)
			for i := range torrents {
				torrents[i] = fmt.Sprintf(`{"torrentId":%d,"size":%d,"format":"FLAC","fileCount":3}`, 100+i, 9_000_000+i*10_000)
			}
			torrents[len(torrents)-1] = `{"torrentId":77,"size":1000500,"format":"FLAC","fileCount":3}`
			_, _ = fmt.Fprintf(w, `{"status":"success","response":{"results":[{"groupId":3,"groupName":"Popular Album","torrents":[%s]}]}}`, strings.Join(torrents, ","))
		case "torrent":
			detailCalls.Add(1)
			_, _ = w.Write([]byte(`{"status":"success","response":{"group":{"id":3,"name":"Popular Album"},"torrent":{"id":77,"size":1000500,"format":"FLAC","filePath":"Popular Album","fileList":"01 - Distinctive Opening Track.flac{{{600000}}}|||02 - Second Song.flac{{{400000}}}|||album.log{{{500}}}"}}}`))
		default:
			t.Errorf("unexpected request: %s", r.URL.RawQuery)
		}
	}))
	t.Cleanup(server.Close)

	client := fakeSiteClient(t, "orpheus.network", server.URL)
	localFiles := map[string]int64{
		"Album/01 - Distinctive Opening Track.flac": 600_000,
		"Album/02 - Second Song.flac":               400_000,
	}
	match, err := FindMatch(t.Context(), client, nil, localFiles, 1_000_000, FindOptions{})
	if err != nil {
		t.Fatalf("FindMatch: %v", err)
	}
	if match == nil || match.TorrentID != 77 || match.Kind != MatchAudio {
		t.Fatalf("unexpected match: %+v", match)
	}
	if browseCalls.Load() != 1 {
		t.Fatalf("browseCalls=%d, want 1", browseCalls.Load())
	}
	if detailCalls.Load() != 1 {
		t.Fatalf("detailCalls=%d, want 1", detailCalls.Load())
	}
}

func TestDistinctGroupCount(t *testing.T) {
	if got := distinctGroupCount(nil); got != 0 {
		t.Fatalf("empty = %d, want 0", got)
	}
	sameGroup := make([]TorrentSearchResult, 25)
	for i := range sameGroup {
		sameGroup[i] = TorrentSearchResult{TorrentID: int64(i + 1), GroupID: 3}
	}
	if got := distinctGroupCount(sameGroup); got != 1 {
		t.Fatalf("sameGroup = %d, want 1", got)
	}
	ungrouped := make([]TorrentSearchResult, 21)
	for i := range ungrouped {
		ungrouped[i] = TorrentSearchResult{TorrentID: int64(i + 1), GroupID: 0}
	}
	if got := distinctGroupCount(ungrouped); got != 21 {
		t.Fatalf("ungrouped = %d, want 21", got)
	}
	mixed := []TorrentSearchResult{
		{TorrentID: 1, GroupID: 10},
		{TorrentID: 2, GroupID: 10},
		{TorrentID: 3, GroupID: 20},
		{TorrentID: 4, GroupID: 0},
	}
	if got := distinctGroupCount(mixed); got != 3 {
		t.Fatalf("mixed = %d, want 3", got)
	}
}

func TestSelectSearchFilenamesRanksByQueryAndDeduplicates(t *testing.T) {
	got := selectSearchFilenames(map[string]int64{
		"Very Long Deluxe Edition Subfolder Name/01 - Short.flac": 100,
		"D2/02 - Much Longer Distinctive Song Title.flac":         100,
		"CD1/03 - Repeated Name.flac":                             100,
		"CD2/03 - repeated name.flac":                             100,
		"cover.jpg":                                               10,
		"folder.jpg":                                              10,
		"front.jpg":                                               10,
		"back.jpg":                                                10,
		"booklet.jpg":                                             10,
		"Notes.txt":                                               10,
	}, 5)
	want := []string{
		"D2/02 - Much Longer Distinctive Song Title.flac",
		"CD1/03 - Repeated Name.flac",
		"Very Long Deluxe Edition Subfolder Name/01 - Short.flac",
		"Notes.txt",
	}
	if !slices.Equal(got, want) {
		t.Fatalf("selectSearchFilenames = %q, want %q", got, want)
	}
}

func TestFindMatchNonAudioDecidesOnFirstNarrowBrowse(t *testing.T) {
	t.Run("multi-file book stops after one narrow browse", func(t *testing.T) {
		upload := oldFlagUpload(t, map[string]int64{
			"Chapter 01 - Introduction.pdf": 100,
			"Chapter 02 - Background.pdf":   100,
			"Chapter 03 - Methods.pdf":      100,
			"Chapter 04 - Results.pdf":      100,
			"Chapter 05 - Summary.pdf":      100,
		})
		current, _ := legacyFlagHashes(t, upload)
		client, requests := lookupSite(t, func(action, _ string) (int, string) {
			if action == "torrent" {
				return http.StatusOK, noHashMatch
			}
			return http.StatusOK, browseAnswer(999)
		})

		var trace FindTrace
		match, err := FindMatch(t.Context(), client, upload, nil, 500, FindOptions{Trace: &trace})
		if trace.MissReason != "no matching total size" {
			t.Fatalf("miss reason = %q", trace.MissReason)
		}
		if match != nil || err != nil {
			t.Fatalf("match=%+v err=%v, want nil, nil", match, err)
		}
		if want := []string{"torrent " + current, "browse Chapter 01 - Introduction"}; !slices.Equal(requests(), want) {
			t.Fatalf("requests = %q, want %q", requests(), want)
		}
	})

	t.Run("music sidecar miss does not block old-flag hash", func(t *testing.T) {
		upload := oldFlagUpload(t, map[string]int64{
			"01 - Common Song.flac": 120,
			"Unique Rip Notes.log":  3,
		})
		current, old := legacyFlagHashes(t, upload)
		client, requests := lookupSite(t, func(action, value string) (int, string) {
			switch {
			case action == "torrent" && value == old:
				return http.StatusOK, `{"status":"success","response":{"group":{"id":3,"name":"Album"},"torrent":{"id":7,"size":123}}}`
			case action == "torrent":
				return http.StatusOK, noHashMatch
			case value == "01 - Common Song":
				return http.StatusOK, moreThanTwentyResults()
			default:
				return http.StatusOK, browseAnswer()
			}
		})

		match, err := FindMatch(t.Context(), client, upload, nil, 123, FindOptions{})
		if err != nil || match == nil || match.Kind != MatchHash || match.TargetHash.Upper() != old {
			t.Fatalf("match=%+v err=%v, want old-flag hash match", match, err)
		}
		if want := []string{"torrent " + current, "browse 01 - Common Song", "browse Unique Rip Notes", "torrent " + old}; !slices.Equal(requests(), want) {
			t.Fatalf("requests = %q, want %q", requests(), want)
		}
	})
}

func TestFindMatchDeadlineBoundedFallback(t *testing.T) {
	orpheusUpload := func(t *testing.T) ([]byte, string, string) {
		t.Helper()
		list := []any{
			map[string]any{"length": int64(100), "path": []any{"01 - Common One.flac"}},
			map[string]any{"length": int64(100), "path": []any{"02 - Common Two Track.flac"}},
			map[string]any{"length": int64(100), "path": []any{"03 - Common Three.flac"}},
		}
		body, err := encodeBencode(map[string]any{
			"announce": "https://tracker.example/announce",
			"info":     map[string]any{"files": list, "name": "Single", "piece length": int64(16384), "pieces": "", "source": "RED"},
		})
		if err != nil {
			t.Fatalf("encode torrent: %v", err)
		}
		hashes, err := testSite(t, "orpheus.network").TargetHashes(body)
		if err != nil || len(hashes) != 2 {
			t.Fatalf("target hashes %v: %v", hashes, err)
		}
		return body, hashes[0].Upper(), hashes[1].Upper()
	}

	t.Run("Orpheus stops fallback browses in time for old-flag hash", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			upload, current, old := orpheusUpload(t)
			var mu sync.Mutex
			var requests []string
			handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				q := r.URL.Query()
				action, value := q.Get("action"), q.Get("hash")+q.Get("filelist")
				mu.Lock()
				requests = append(requests, action+" "+value)
				mu.Unlock()
				switch {
				case action == "torrent" && value == old:
					_, _ = w.Write([]byte(`{"status":"success","response":{"group":{"id":3,"name":"Single"},"torrent":{"id":7,"size":300}}}`))
				case action == "torrent":
					_, _ = w.Write([]byte(noHashMatch))
				default:
					_, _ = w.Write([]byte(moreThanTwentyResults()))
				}
			})
			client := NewClient(testSite(t, "orpheus.network"), "key", NewRequestSlots(), Route{BaseURL: "http://gazelle.example.invalid", Transport: testutil.ServeInProcess(handler)})

			if _, err := client.SearchByFilename(t.Context(), "previous album"); err != nil {
				t.Fatalf("seed previous browse: %v", err)
			}
			mu.Lock()
			requests = nil
			mu.Unlock()

			ctx, cancel := context.WithTimeout(t.Context(), 45*time.Second)
			defer cancel()
			match, err := FindMatch(ctx, client, upload, nil, 300, FindOptions{})
			if err != nil {
				t.Fatalf("FindMatch: %v", err)
			}
			if match == nil || match.Kind != MatchHash || match.TargetHash.Upper() != old {
				t.Fatalf("match = %+v, want old-flag hash match", match)
			}
			want := []string{
				"torrent " + current,
				"browse 02 - Common Two Track",
				"browse 03 - Common Three",
				"torrent " + old,
			}
			mu.Lock()
			got := slices.Clone(requests)
			mu.Unlock()
			if !slices.Equal(got, want) {
				t.Fatalf("requests = %q, want %q", got, want)
			}
		})
	})

	t.Run("Orpheus contention pushing old-flag hash past deadline still fails", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			upload, _, _ := orpheusUpload(t)
			slots := NewRequestSlots()
			var browseCount atomic.Int32
			blockersDone := make(chan struct{})
			var client *Client
			handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Query().Get("action") == "torrent" {
					_, _ = w.Write([]byte(noHashMatch))
					return
				}
				if browseCount.Add(1) == 1 {
					go func() {
						defer close(blockersDone)
						for range 4 {
							_, _ = client.SearchByFilename(t.Context(), "other")
						}
					}()
					synctest.Wait()
				}
				_, _ = w.Write([]byte(moreThanTwentyResults()))
			})
			client = NewClient(testSite(t, "orpheus.network"), "key", slots, Route{BaseURL: "http://gazelle.example.invalid", Transport: testutil.ServeInProcess(handler)})

			ctx, cancel := context.WithTimeout(t.Context(), 45*time.Second)
			defer cancel()
			match, err := FindMatch(ctx, client, upload, nil, 300, FindOptions{})
			if match != nil || !errors.Is(err, context.DeadlineExceeded) {
				t.Fatalf("match=%+v err=%v, want DeadlineExceeded", match, err)
			}
			<-blockersDone
		})
	})

	t.Run("Orpheus slot deadline on fallback browse with no legacy hash returns no match", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			slots := NewRequestSlots()
			blockerCtx, cancelBlockers := context.WithCancel(t.Context())
			var blockers sync.WaitGroup
			var browseCount atomic.Int32
			var client *Client
			handler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				if browseCount.Add(1) == 1 {
					for range 4 {
						blockers.Go(func() {
							_, _ = client.SearchByFilename(blockerCtx, "other")
						})
					}
					synctest.Wait()
				}
				_, _ = w.Write([]byte(moreThanTwentyResults()))
			})
			client = NewClient(testSite(t, "orpheus.network"), "key", slots, Route{BaseURL: "http://gazelle.example.invalid", Transport: testutil.ServeInProcess(handler)})

			ctx, cancel := context.WithTimeout(t.Context(), 45*time.Second)
			defer cancel()
			match, err := FindMatch(ctx, client, nil, map[string]int64{
				"01 - Common One.flac":       100,
				"02 - Common Two Track.flac": 100,
			}, 200, FindOptions{})
			cancelBlockers()
			blockers.Wait()
			if match != nil || err != nil {
				t.Fatalf("match=%+v err=%v, want nil, nil", match, err)
			}
			if browseCount.Load() != 1 {
				t.Fatalf("browseCount=%d, want 1", browseCount.Load())
			}
		})
	})

	t.Run("slot deadline before any browse still fails", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			handler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				_, _ = w.Write([]byte(browseAnswer()))
			})
			client := NewClient(testSite(t, "orpheus.network"), "key", NewRequestSlots(), Route{BaseURL: "http://gazelle.example.invalid", Transport: testutil.ServeInProcess(handler)})
			if _, err := client.SearchByFilename(t.Context(), "previous"); err != nil {
				t.Fatalf("seed previous browse: %v", err)
			}

			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			match, err := FindMatch(ctx, client, nil, map[string]int64{"01 - Track.flac": 100}, 100, FindOptions{})
			if match != nil || !errors.Is(err, context.DeadlineExceeded) {
				t.Fatalf("match=%+v err=%v, want DeadlineExceeded", match, err)
			}
		})
	})

	t.Run("HTTP timeout on second browse still reports ErrNoAnswer", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			var browseCount atomic.Int32
			handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if browseCount.Add(1) == 1 {
					_, _ = w.Write([]byte(moreThanTwentyResults()))
					return
				}
				<-r.Context().Done()
			})
			client := NewClient(testSite(t, "redacted.sh"), "key", NewRequestSlots(), Route{BaseURL: "http://gazelle.example.invalid", Transport: testutil.ServeInProcess(handler)})

			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			match, err := FindMatch(ctx, client, nil, map[string]int64{
				"01 - First Longer Song.flac": 100,
				"02 - Second Song.flac":       100,
			}, 200, FindOptions{})
			if match != nil || !errors.Is(err, ErrNoAnswer) {
				t.Fatalf("match=%+v err=%v, want ErrNoAnswer", match, err)
			}
		})
	})

	t.Run("context cancel stops immediately", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			var browseCount atomic.Int32
			handler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				browseCount.Add(1)
				cancel()
				_, _ = w.Write([]byte(moreThanTwentyResults()))
			})
			client := NewClient(testSite(t, "orpheus.network"), "key", NewRequestSlots(), Route{BaseURL: "http://gazelle.example.invalid", Transport: testutil.ServeInProcess(handler)})

			match, err := FindMatch(ctx, client, nil, map[string]int64{
				"01 - First Longer Song.flac": 100,
				"02 - Second Song.flac":       100,
			}, 200, FindOptions{})
			if match != nil || !errors.Is(err, context.Canceled) {
				t.Fatalf("match=%+v err=%v, want Canceled", match, err)
			}
			if browseCount.Load() != 1 {
				t.Fatalf("browseCount=%d, want 1", browseCount.Load())
			}
		})
	})

	t.Run("Redacted still runs all five filename searches inside 45s", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			var browseCount atomic.Int32
			handler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				browseCount.Add(1)
				_, _ = w.Write([]byte(moreThanTwentyResults()))
			})
			client := NewClient(testSite(t, "redacted.sh"), "key", NewRequestSlots(), Route{BaseURL: "http://gazelle.example.invalid", Transport: testutil.ServeInProcess(handler)})

			ctx, cancel := context.WithTimeout(t.Context(), 45*time.Second)
			defer cancel()
			match, err := FindMatch(ctx, client, nil, map[string]int64{
				"01 - Track Alpha.flac":   100,
				"02 - Track Bravo.flac":   100,
				"03 - Track Charlie.flac": 100,
				"04 - Track Delta.flac":   100,
				"05 - Track Echo.flac":    100,
				"06 - Track Foxtrot.flac": 100,
			}, 600, FindOptions{})
			if match != nil || err != nil {
				t.Fatalf("match=%+v err=%v, want nil, nil", match, err)
			}
			if browseCount.Load() != 5 {
				t.Fatalf("browseCount=%d, want 5", browseCount.Load())
			}
		})
	})
}
