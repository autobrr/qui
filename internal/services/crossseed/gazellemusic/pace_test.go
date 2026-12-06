// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package gazellemusic

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/autobrr/qui/internal/testutil"
)

const (
	orpheusSiteBudget = 60_000
	quiOrpheusBudget  = 55_000
	arrivesEarlyBy    = 500 * time.Millisecond

	afterOrpheusLookup   = 2 * time.Second
	afterOrpheusBrowse   = 10909090910 * time.Nanosecond
	afterOrpheusDownload = 3272727273 * time.Nanosecond
)

var orpheusSiteCost = map[string]int{"browse": 10_000, "download": 3_000, "torrent": 1_500, "index": 1_500}

type orpheusRequest struct {
	at      time.Duration
	action  string
	refused bool
}

type budgetedOrpheus struct {
	start time.Time
	mu    sync.Mutex
	seen  []orpheusRequest
}

func (o *budgetedOrpheus) client(t *testing.T) *Client {
	t.Helper()
	return NewClient(testSite(t, "orpheus.network"), "key", NewRequestSlots(), Route{BaseURL: "http://gazelle.example.invalid", Transport: testutil.ServeInProcess(o)})
}

func (o *budgetedOrpheus) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	o.mu.Lock()
	request := orpheusRequest{at: time.Since(o.start), action: r.URL.Query().Get("action")}
	o.seen = append(o.seen, request)
	request.refused = spentInWindow(o.seen, len(o.seen)-1, time.Minute+arrivesEarlyBy) > orpheusSiteBudget
	o.seen[len(o.seen)-1] = request
	o.mu.Unlock()
	switch {
	case request.refused:
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte(`{"status":"failure","error":"Rate limit exceeded","info":{"source":"Orpheus","ttl":60}}`))
	case request.action == "download":
		_, _ = w.Write([]byte("d4:infod4:name1:aee"))
	default:
		_, _ = w.Write([]byte(`{"status":"success","response":{"results":[]}}`))
	}
}

func (o *budgetedOrpheus) requests() []orpheusRequest {
	o.mu.Lock()
	defer o.mu.Unlock()
	return slices.Clone(o.seen)
}

func spentInWindow(requests []orpheusRequest, last int, window time.Duration) int {
	spent := 0
	for _, request := range requests[:last+1] {
		if request.at > requests[last].at-window {
			spent += orpheusSiteCost[request.action]
		}
	}
	return spent
}

func TestOrpheusStreamsStayUnderItsBudgetAndItsFiveRequestsInTenSeconds(t *testing.T) {
	hashLookup := hashLookupOf(testHash(t))
	download := downloadWaiting(time.Minute)
	tests := []struct {
		name      string
		album     []clientRequest
		albums    int
		wantFirst []time.Duration
	}{
		{
			name:   "filename searches only",
			album:  []clientRequest{filenameSearch},
			albums: 30,
			wantFirst: []time.Duration{
				0, afterOrpheusBrowse, 2 * afterOrpheusBrowse, 3 * afterOrpheusBrowse, 4 * afterOrpheusBrowse,
				61 * time.Second, 61*time.Second + afterOrpheusBrowse,
			},
		},
		{
			name:   "unmatched albums",
			album:  []clientRequest{hashLookup, filenameSearch},
			albums: 30,
			wantFirst: []time.Duration{
				0, afterOrpheusLookup,
				afterOrpheusLookup + afterOrpheusBrowse, 2*afterOrpheusLookup + afterOrpheusBrowse,
				2 * (afterOrpheusLookup + afterOrpheusBrowse), 2*(afterOrpheusLookup+afterOrpheusBrowse) + afterOrpheusLookup,
				3 * (afterOrpheusLookup + afterOrpheusBrowse), 3*(afterOrpheusLookup+afterOrpheusBrowse) + afterOrpheusLookup,
				4 * (afterOrpheusLookup + afterOrpheusBrowse), 61*time.Second + afterOrpheusLookup,
			},
		},
		{
			name:      "albums that need two filename searches",
			album:     []clientRequest{hashLookup, filenameSearch, filenameSearch},
			albums:    30,
			wantFirst: []time.Duration{0, afterOrpheusLookup, afterOrpheusLookup + afterOrpheusBrowse},
		},
		{
			name:   "a request that fills the budget to the last unit",
			album:  append(slices.Repeat([]clientRequest{hashLookup}, 10), slices.Repeat([]clientRequest{filenameSearch}, 4)...),
			albums: 1,
			wantFirst: []time.Duration{
				0, afterOrpheusLookup, 2 * afterOrpheusLookup, 3 * afterOrpheusLookup, 4 * afterOrpheusLookup,
				5 * afterOrpheusLookup, 6 * afterOrpheusLookup, 7 * afterOrpheusLookup, 8 * afterOrpheusLookup, 9 * afterOrpheusLookup,
				10 * afterOrpheusLookup, 10*afterOrpheusLookup + afterOrpheusBrowse,
				10*afterOrpheusLookup + 2*afterOrpheusBrowse, 10*afterOrpheusLookup + 3*afterOrpheusBrowse,
			},
		},
		{
			name:      "hash lookups only",
			album:     []clientRequest{hashLookup},
			albums:    60,
			wantFirst: []time.Duration{0, afterOrpheusLookup, 2 * afterOrpheusLookup, 3 * afterOrpheusLookup, 4 * afterOrpheusLookup, 5 * afterOrpheusLookup},
		},
		{
			name:      "hash matches with their downloads",
			album:     []clientRequest{hashLookup, download},
			albums:    40,
			wantFirst: []time.Duration{0, afterOrpheusLookup, afterOrpheusLookup + afterOrpheusDownload, 2*afterOrpheusLookup + afterOrpheusDownload},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				site := &budgetedOrpheus{start: time.Now()}
				client := site.client(t)

				for range tt.albums {
					for _, request := range tt.album {
						if err := request(t.Context(), client); err != nil {
							t.Fatalf("a request of the stream failed: %v", err)
						}
					}
				}

				requests := site.requests()
				sentAt := make([]time.Duration, len(requests))
				for i, request := range requests {
					sentAt[i] = request.at
					if request.refused {
						t.Fatalf("Orpheus refused request %d (%s) at %s", i, request.action, request.at)
					}
					if spent := spentInWindow(requests, i, time.Minute); spent > quiOrpheusBudget {
						t.Fatalf("the 60 seconds up to request %d at %s cost %d, want at most %d", i, request.at, spent, quiOrpheusBudget)
					}
					if i >= 5 && request.at-requests[i-5].at < 10*time.Second {
						t.Fatalf("requests %d to %d went within %s, want at most 5 requests in 10 seconds", i-5, i, request.at-requests[i-5].at)
					}
				}
				if len(sentAt) != tt.albums*len(tt.album) {
					t.Fatalf("the site got %d requests, want %d", len(sentAt), tt.albums*len(tt.album))
				}
				if got := sentAt[:len(tt.wantFirst)]; !slices.Equal(got, tt.wantFirst) {
					t.Fatalf("the first requests went at %v, want %v", got, tt.wantFirst)
				}
			})
		})
	}
}

func TestQueuedCallerCountsTheWeightOfTheRequestsAheadOfIt(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		site := &budgetedOrpheus{start: time.Now()}
		client := site.client(t)
		searchErrs := make(chan error, 2)
		for range 2 {
			go func() { searchErrs <- filenameSearch(t.Context(), client) }()
			synctest.Wait()
		}

		shortCtx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
		defer cancel()
		_, shortErr := client.SearchByHash(shortCtx, testHash(t))
		if !errors.Is(shortErr, context.DeadlineExceeded) {
			t.Fatalf("a search whose turn comes after its 20 seconds failed with %v, want a deadline error", shortErr)
		}
		if waited := time.Since(site.start); waited != 0 {
			t.Fatalf("the search whose turn comes after its deadline waited %s, want no wait", waited)
		}

		if _, err := client.DownloadTorrent(t.Context(), 1, 0); err != nil {
			t.Fatalf("the Add that waits for its turn: %v", err)
		}
		for range 2 {
			if err := <-searchErrs; err != nil {
				t.Fatalf("a queued filename search: %v", err)
			}
		}
		want := []time.Duration{0, afterOrpheusBrowse, 2 * afterOrpheusBrowse}
		requests := site.requests()
		sentAt := make([]time.Duration, len(requests))
		for i, request := range requests {
			sentAt[i] = request.at
		}
		if !slices.Equal(sentAt, want) {
			t.Fatalf("the site got requests at %v, want %v", sentAt, want)
		}
		if requests[2].action != "download" {
			t.Fatalf("the last request was %q, want the Add's download", requests[2].action)
		}
	})
}
