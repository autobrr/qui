package gazellemusic

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestMakeSearchQuery(t *testing.T) {
	for filename, want := range map[string]string{
		"Album/01 - Song (Live).flac": "01 Song Live",
		"103-artist-song_title.flac":  "103 artist song title",
		"06. L'été [Björk] {東京}.flac": "06 L été Björk 東京",
		"[Cover].jpg":                 "",
		"---__().flac":                "",
	} {
		if got := makeSearchQuery(filename); got != want {
			t.Errorf("makeSearchQuery(%q) = %q, want %q", filename, got, want)
		}
	}
}

func FuzzMakeSearchQuery(f *testing.F) {
	f.Add("06 - Nightfall (feat. Søl & Léa).flac")
	f.Add("CD1/[folder].png")
	words := regexp.MustCompile(`^[\p{L}\p{Nd}]+( [\p{L}\p{Nd}]+)*$`)
	f.Fuzz(func(t *testing.T, filename string) {
		query := makeSearchQuery(filename)
		if query != "" && (!words.MatchString(query) || makeSearchQuery(query) != query) {
			t.Fatalf("invalid search query %q for %q", query, filename)
		}
	})
}

func TestFindMatchBroadFilenameFallback(t *testing.T) {
	for _, tt := range []struct {
		name       string
		count      int
		firstExact bool
		wantMatch  bool
		wantBrowse int32
	}{
		{"empty results try another filename", 0, false, true, 2},
		{"20 unrelated results stop", 20, false, false, 1},
		{"21 unrelated results try another filename", 21, false, true, 2},
		{"21 results with an exact total stop", 21, true, true, 1},
	} {
		t.Run(tt.name, func(t *testing.T) {
			var browseCalls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Query().Get("action") {
				case "browse":
					browseCalls.Add(1)
					groups := make([]string, tt.count)
					for i := range groups {
						groups[i] = fmt.Sprintf(`{"groupId":%d,"groupName":"Synthetic Album %d","torrents":[{"torrentId":%d,"size":1000}]}`, i+1, i+1, 100+i)
					}
					if tt.firstExact {
						groups[len(groups)-1] = `{"groupId":999,"groupName":"Synthetic Album","torrents":[{"torrentId":7,"size":300}]}`
					} else if r.URL.Query().Get("filelist") == "02 Brief Live" {
						groups = []string{`{"groupId":999,"groupName":"Synthetic Album","torrents":[{"torrentId":7,"size":300}]}`}
					}
					_, _ = fmt.Fprintf(w, `{"status":"success","response":{"results":[%s]}}`, strings.Join(groups, ","))
				default:
					t.Errorf("unexpected request: %s", r.URL.RawQuery)
				}
			}))
			t.Cleanup(server.Close)
			client := fakeSiteClient(t, "orpheus.network", server.URL)
			match, err := FindMatch(t.Context(), client, nil, map[string]int64{"Album/01 - A distinctive longer song.flac": 100, "Album/02 - Brief (Live).flac": 200}, 300, FindOptions{})
			if err != nil || (match != nil) != tt.wantMatch {
				t.Fatalf("match=%+v err=%v, wantMatch=%v", match, err, tt.wantMatch)
			}
			if match != nil && (match.TorrentID != 7 || match.Kind != MatchSize || !match.TargetHash.IsZero()) {
				t.Fatalf("unexpected match: %+v", match)
			}
			if browseCalls.Load() != tt.wantBrowse {
				t.Fatalf("browse=%d, want %d", browseCalls.Load(), tt.wantBrowse)
			}
		})
	}
}

func TestFindMatchEqualTotalNeedsNoMetadata(t *testing.T) {
	for _, tt := range []struct {
		name              string
		total, browseSize int64
		wantMatch         bool
	}{
		{"equal total", 123, 123, true},
		{"unknown local total", 0, 0, false},
		{"unequal total outside window", 123, 999, false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Query().Get("action") != "browse" {
					t.Errorf("unexpected request: %s", r.URL.RawQuery)
					return
				}
				_, _ = fmt.Fprintf(w, `{"status":"success","response":{"results":[{"groupId":3,"groupName":"Album","torrents":[{"torrentId":7,"size":%d}]}]}}`, tt.browseSize)
			}))
			defer server.Close()
			client := fakeSiteClient(t, "orpheus.network", server.URL)
			match, err := FindMatch(t.Context(), client, nil, map[string]int64{"01 - Synthetic Track.flac": tt.total}, tt.total, FindOptions{})
			if err != nil || (match != nil) != tt.wantMatch {
				t.Fatalf("match=%+v err=%v", match, err)
			}
			if match != nil && (match.Kind != MatchSize || match.TorrentID != 7 || match.Size != 123 || !match.TargetHash.IsZero() || !match.QueriedHash.IsZero()) {
				t.Fatalf("wrong evidence: %+v", match)
			}
		})
	}
}

func legacyFlagTorrent(t *testing.T) []byte {
	t.Helper()
	body, err := encodeBencode(map[string]any{
		"announce": "https://tracker.example/announce",
		"info": map[string]any{
			"length": int64(123),
			"name":   "test",
			"source": "OPS",
		},
	})
	if err != nil {
		t.Fatalf("encode torrent: %v", err)
	}
	return body
}

const noHashMatch = `{"status":"failure","error":"bad hash parameter"}`

func browseAnswer(sizes ...int64) string {
	torrents := make([]string, len(sizes))
	for i, size := range sizes {
		torrents[i] = fmt.Sprintf(`{"torrentId":%d,"size":%d}`, 7+i, size)
	}
	return `{"status":"success","response":{"results":[{"groupId":3,"groupName":"Synthetic Album","torrents":[` + strings.Join(torrents, ",") + `]}]}}`
}

func moreThanTwentyResults() string {
	groups := make([]string, maxSearchGroups+1)
	for i := range groups {
		groups[i] = fmt.Sprintf(`{"groupId":%d,"groupName":"Synthetic Album %d","torrents":[{"torrentId":%d,"size":1000}]}`, i+1, i+1, 7+i)
	}
	return `{"status":"success","response":{"results":[` + strings.Join(groups, ",") + `]}}`
}

func lookupSite(t *testing.T, answer func(action, value string) (int, string)) (*Client, func() []string) {
	t.Helper()
	var mu sync.Mutex
	var requests []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		query := r.URL.Query()
		action, value := query.Get("action"), query.Get("hash")+query.Get("filelist")
		mu.Lock()
		requests = append(requests, action+" "+value)
		mu.Unlock()
		status, body := answer(action, value)
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(server.Close)
	return fakeSiteClient(t, "redacted.sh", server.URL), func() []string {
		mu.Lock()
		defer mu.Unlock()
		return slices.Clone(requests)
	}
}

func oldFlagUpload(t *testing.T, files map[string]int64) []byte {
	t.Helper()
	list := make([]any, 0, len(files))
	for _, name := range slices.Sorted(maps.Keys(files)) {
		list = append(list, map[string]any{"length": files[name], "path": []any{name}})
	}
	body, err := encodeBencode(map[string]any{
		"announce": "https://tracker.example/announce",
		"info":     map[string]any{"files": list, "name": "Album", "piece length": int64(16384), "pieces": "", "source": "OPS"},
	})
	if err != nil {
		t.Fatalf("encode torrent: %v", err)
	}
	return body
}

func legacyFlagHashes(t *testing.T, torrent []byte) (current, old string) {
	t.Helper()
	hashes, err := testSite(t, "redacted.sh").TargetHashes(torrent)
	if err != nil || len(hashes) != 2 {
		t.Fatalf("target hashes %v: %v", hashes, err)
	}
	return hashes[0].Upper(), hashes[1].Upper()
}

func TestFindMatchEmptyTrackSearches(t *testing.T) {
	files := make(map[string]int64)
	for i := range 6 {
		files[fmt.Sprintf("%02d - Track.flac", i+1)] = 100
	}
	upload := oldFlagUpload(t, files)
	current, _ := legacyFlagHashes(t, upload)
	client, requests := lookupSite(t, func(action, _ string) (int, string) {
		if action == "torrent" {
			return http.StatusOK, noHashMatch
		}
		return http.StatusOK, browseAnswer()
	})
	match, err := FindMatch(t.Context(), client, upload, nil, 600, FindOptions{})
	if err != nil || match != nil {
		t.Fatalf("match=%+v err=%v", match, err)
	}
	want := []string{"torrent " + current, "browse 01 Track", "browse 02 Track", "browse 03 Track", "browse 04 Track", "browse 05 Track"}
	if !slices.Equal(requests(), want) {
		t.Fatalf("requests = %q, want %q", requests(), want)
	}
}

func TestFindMatchDecisiveMissSendsTwoRequests(t *testing.T) {
	upload := oldFlagUpload(t, map[string]int64{"01 - Synthetic Track.flac": 123, "cover.jpg": 5})
	current, _ := legacyFlagHashes(t, upload)
	client, requests := lookupSite(t, func(action, _ string) (int, string) {
		if action == "torrent" {
			return http.StatusOK, noHashMatch
		}
		return http.StatusOK, browseAnswer(999)
	})

	match, err := FindMatch(t.Context(), client, upload, nil, 128, FindOptions{})

	if match != nil || err != nil {
		t.Fatalf("expected no match and no error, got %+v, %v", match, err)
	}
	if want := []string{"torrent " + current, "browse 01 Synthetic Track"}; !slices.Equal(requests(), want) {
		t.Fatalf("the site got %q, want %q", requests(), want)
	}
}

func TestFindMatchFileNameSearchFindsOldFlagUpload(t *testing.T) {
	current, old := legacyFlagHashes(t, legacyFlagTorrent(t))
	client, requests := lookupSite(t, func(action, value string) (int, string) {
		switch {
		case action == "torrent" && value == old:
			return http.StatusOK, `{"status":"success","response":{"group":{"id":3,"name":"Album"},"torrent":{"id":7,"size":123}}}`
		case action == "torrent":
			return http.StatusOK, noHashMatch
		}
		return http.StatusOK, browseAnswer(123)
	})

	match, err := FindMatch(t.Context(), client, legacyFlagTorrent(t), map[string]int64{"test.flac": 123}, 123, FindOptions{})

	if err != nil {
		t.Fatalf("FindMatch: %v", err)
	}
	if match == nil || match.Kind != MatchSize || match.TorrentID != 7 || !match.TargetHash.IsZero() {
		t.Fatalf("expected the old-flag upload as a file-name match, got %+v", match)
	}
	if want := []string{"torrent " + current, "browse test"}; !slices.Equal(requests(), want) {
		t.Fatalf("the site got %q, want %q", requests(), want)
	}
}

func TestFindMatchSearchesTheFileNamesOfTheTorrentAfterALocalRename(t *testing.T) {
	upload := oldFlagUpload(t, map[string]int64{"01 - Synthetic Track.flac": 123})
	current, old := legacyFlagHashes(t, upload)
	client, requests := lookupSite(t, func(action, value string) (int, string) {
		switch {
		case action == "torrent" && value == old:
			return http.StatusOK, `{"status":"success","response":{"group":{"id":3,"name":"Album"},"torrent":{"id":7,"size":123}}}`
		case action == "torrent":
			return http.StatusOK, noHashMatch
		case value == "01 Synthetic Track":
			return http.StatusOK, browseAnswer(123)
		}
		return http.StatusOK, browseAnswer()
	})

	match, err := FindMatch(t.Context(), client, upload, map[string]int64{"Album/01 - Renamed In The Client.flac": 123}, 123, FindOptions{})

	if err != nil {
		t.Fatalf("FindMatch: %v", err)
	}
	if match == nil || match.TorrentID != 7 {
		t.Fatalf("expected the old-flag upload, got %+v", match)
	}
	if want := []string{"torrent " + current, "browse 01 Synthetic Track"}; !slices.Equal(requests(), want) {
		t.Fatalf("the site got %q, want %q", requests(), want)
	}
}

func TestFindMatchAsksTheOldFlagHashWhenTheFileNameSearchCannotDecide(t *testing.T) {
	current, old := legacyFlagHashes(t, legacyFlagTorrent(t))
	searchFiles := map[string]int64{"test.flac": 123}
	searchRequests := []string{"torrent " + current, "browse test", "torrent " + old}
	for _, tc := range []struct {
		name, torrent, infoHash string
		files                   map[string]int64
		wantErr                 bool
		wantRequests            []string
	}{
		{name: "every search returns more than 20 results, answer names the hash", infoHash: `,"infoHash":"` + old + `"`, files: searchFiles, wantRequests: searchRequests},
		{name: "every search returns more than 20 results, answer leaves the hash out", files: searchFiles, wantRequests: searchRequests},
		{name: "every search returns more than 20 results, answer names another hash", infoHash: `,"infoHash":"0000000000000000000000000000000000000001"`, files: searchFiles, wantErr: true, wantRequests: searchRequests},
		{name: "every search returns more than 20 results, answer has no torrent ID", torrent: `"id":0,"size":123`, files: searchFiles, wantErr: true, wantRequests: searchRequests},
		{name: "every search returns more than 20 results, answer has no size", torrent: `"id":7,"size":0`, files: searchFiles, wantErr: true, wantRequests: searchRequests},
	} {
		t.Run(tc.name, func(t *testing.T) {
			client, requests := lookupSite(t, func(action, value string) (int, string) {
				switch {
				case action == "torrent" && value == old:
					return http.StatusOK, `{"status":"success","response":{"group":{"id":3,"name":"Album"},"torrent":{` + cmp.Or(tc.torrent, `"id":7,"size":123`) + tc.infoHash + `}}}`
				case action == "torrent":
					return http.StatusOK, noHashMatch
				}
				return http.StatusOK, moreThanTwentyResults()
			})

			match, err := FindMatch(t.Context(), client, legacyFlagTorrent(t), tc.files, 123, FindOptions{})

			if want := tc.wantRequests; !slices.Equal(requests(), want) {
				t.Fatalf("the site got %q, want %q", requests(), want)
			}
			if tc.wantErr {
				if !errors.Is(err, ErrInconsistentIdentity) {
					t.Fatalf("expected an identity error, got %+v, %v", match, err)
				}
				return
			}
			if err != nil {
				t.Fatalf("FindMatch: %v", err)
			}
			if match == nil || match.Kind != MatchHash || match.TargetHash.Upper() != old || match.QueriedHash.Upper() != old || match.TorrentID != 7 {
				t.Fatalf("expected the old-flag upload as a hash match, got %+v", match)
			}
		})
	}
}

func TestFindMatchAsksTheOldFlagHashWhenNoFileNameGivesAQuery(t *testing.T) {
	upload := oldFlagUpload(t, map[string]int64{"cover.jpg": 123})
	current, old := legacyFlagHashes(t, upload)
	client, requests := lookupSite(t, func(_, value string) (int, string) {
		if value == old {
			return http.StatusOK, `{"status":"success","response":{"group":{"id":3,"name":"Album"},"torrent":{"id":7,"size":123}}}`
		}
		return http.StatusOK, noHashMatch
	})

	match, err := FindMatch(t.Context(), client, upload, nil, 123, FindOptions{})

	if err != nil || match == nil || match.Kind != MatchHash || match.TargetHash.Upper() != old {
		t.Fatalf("expected the old-flag upload as a hash match, got %+v, %v", match, err)
	}
	if want := []string{"torrent " + current, "torrent " + old}; !slices.Equal(requests(), want) {
		t.Fatalf("the site got %q, want %q", requests(), want)
	}
}

func TestFindMatchReturnsTheFileNameSearchErrorAfterAnOldFlagMiss(t *testing.T) {
	current, old := legacyFlagHashes(t, legacyFlagTorrent(t))
	client, requests := lookupSite(t, func(action, _ string) (int, string) {
		if action == "torrent" {
			return http.StatusOK, noHashMatch
		}
		return http.StatusInternalServerError, "boom"
	})

	match, err := FindMatch(t.Context(), client, legacyFlagTorrent(t), map[string]int64{"test.flac": 123}, 123, FindOptions{})

	if serverErr, ok := errors.AsType[*ServerError](err); match != nil || !ok || serverErr.Status != http.StatusInternalServerError {
		t.Fatalf("expected the file-name search error, got %+v, %v", match, err)
	}
	if want := []string{"torrent " + current, "browse test", "torrent " + old}; !slices.Equal(requests(), want) {
		t.Fatalf("the site got %q, want %q", requests(), want)
	}
}

func TestFindMatch_FailedLookupIsAnErrorNotAMiss(t *testing.T) {
	tests := []struct {
		name         string
		torrentBytes []byte
		body         string
		status       int
	}{
		{
			name:         "hash lookup rate limited",
			torrentBytes: legacyFlagTorrent(t),
			body:         `{"status":"failure","error":"rate limit exceeded"}`,
			status:       http.StatusOK,
		},
		{
			name:         "filename search server error",
			torrentBytes: nil,
			body:         "boom",
			status:       http.StatusInternalServerError,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var calls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				calls.Add(1)
				w.WriteHeader(tt.status)
				_, _ = w.Write([]byte(tt.body))
			}))
			defer server.Close()

			client := fakeSiteClient(t, "redacted.sh", server.URL)

			ctx, cancel := context.WithTimeout(t.Context(), 45*time.Second)
			defer cancel()
			match, err := FindMatch(ctx, client, tt.torrentBytes, map[string]int64{"test.flac": 123}, 123, FindOptions{})
			if err == nil {
				t.Fatalf("expected an error, got match %+v", match)
			}
			if match != nil {
				t.Fatalf("expected no match, got %+v", match)
			}
			if got := calls.Load(); got != 1 {
				t.Fatalf("expected the first failed call to end the lookup, got %d calls", got)
			}
		})
	}
}
