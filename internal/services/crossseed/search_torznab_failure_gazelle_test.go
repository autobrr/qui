// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/go-torrent/bencode"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

type gettableIndexerStore struct {
	failingEnabledIndexerStore
}

func (s *gettableIndexerStore) Get(_ context.Context, id int) (*models.TorznabIndexer, error) {
	for _, idx := range s.indexers {
		if idx != nil && idx.ID == id {
			return idx, nil
		}
	}
	return nil, nil
}

const torznabGazelleSourceHash = "223759985c562a644428312c8cd3585d04686847"

var torznabGazelleScope = searchScope{torznabIndexerIDs: []int{1}, gazelle: gazelleAsks("orpheus.network")}

func gazelleAsks(hosts ...string) []GazelleLookup {
	return decideGazelleSites(searchScopeFacts{gazelleKeys: hosts, musicCheckPassed: true})
}

func newTorznabGazelleFixture(t *testing.T, dbName, trackerURL string) (*Service, int, *gazelleClientSet) {
	t.Helper()
	ctx := context.Background()
	db := testdb.NewMigratedSQLite(t, dbName)

	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	instance, err := instanceStore.Create(ctx, "Test", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)

	sourceTorrent := qbt.Torrent{
		Hash:     torznabGazelleSourceHash,
		Name:     "During - LMK (2024 WF)",
		Progress: 1.0,
		Size:     123,
		Tracker:  "https://flacsfor.me/announce",
	}
	sourceFiles := qbt.TorrentFiles{
		{Name: "During - LMK (2024 WF)/01 - Durante - Track.flac", Size: 123},
	}

	type torrentInfoDict struct {
		Length int64  `bencode:"length"`
		Name   string `bencode:"name"`
	}
	type torrentDict struct {
		Announce string          `bencode:"announce"`
		Info     torrentInfoDict `bencode:"info"`
	}
	torrentBytes, err := bencode.Marshal(torrentDict{
		Announce: "https://flacsfor.me/announce",
		Info: torrentInfoDict{
			Length: 123,
			Name:   "During - LMK (2024 WF)",
		},
	})
	require.NoError(t, err)

	clients, err := gazelleClientsForTest()
	require.NoError(t, err)

	prevFindMatch := findGazelleMatch
	findGazelleMatch = func(_ context.Context, _ *gazellemusic.Client, _ []byte, _ map[string]int64, _ int64, _ gazellemusic.FindOptions) (*gazellemusic.Match, error) {
		return &gazellemusic.Match{TorrentID: 4242, Title: "During - LMK (2024 WF)", Size: 123, Kind: gazellemusic.MatchHash, Host: "orpheus.network", TargetHash: mustParseHash(t, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"), QueriedHash: mustParseHash(t, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")}, nil
	}
	t.Cleanup(func() {
		findGazelleMatch = prevFindMatch
	})

	svc := testService(t, Parts{
		Instances: instanceStore,
		Torznab: jackett.NewService(&gettableIndexerStore{failingEnabledIndexerStore{indexers: []*models.TorznabIndexer{
			{
				ID:           1,
				Name:         "Generic Indexer",
				Enabled:      true,
				BaseURL:      trackerURL,
				Backend:      models.TorznabBackendNative,
				Capabilities: []string{"search", "music-search", "audio-search"},
				Categories:   []models.TorznabIndexerCategory{{IndexerID: 1, CategoryID: 3000, CategoryName: "Audio"}},
			},
		}}}, jackett.WithMinRequestInterval(time.Millisecond)),
		Sync: &hashFilteringSyncManager{
			torrents: []qbt.Torrent{sourceTorrent},
			filesByHash: map[string]qbt.TorrentFiles{
				strings.ToLower(torznabGazelleSourceHash): sourceFiles,
			},
			exportedTorrent: torrentBytes,
		},
	})
	return svc, instance.ID, clients
}

func TestSearchTorrentMatches_TorznabFailureKeepsGazelleMatches(t *testing.T) {
	downedTracker := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "internal server error", http.StatusInternalServerError)
	}))
	t.Cleanup(downedTracker.Close)

	svc, instanceID, clients := newTorznabGazelleFixture(t, "crossseed-torznab-fail-gazelle", downedTracker.URL)

	resp, err := svc.searchTorrentMatches(context.Background(), instanceID, torznabGazelleSourceHash, TorrentSearchOptions{}, torznabGazelleScope, clients)

	require.NoError(t, err, "torznab failure must not discard gazelle matches")
	require.NotNil(t, resp)
	require.True(t, resp.Partial, "response should be marked partial when the torznab leg failed")
	require.True(t, resp.TorznabFailed, "the dialog must show that Torznab failed")
	require.Len(t, resp.Results, 1)
	require.True(t, resp.Results[0].SearchDecision.admitted())
	require.Equal(t, instanceID, resp.Results[0].SearchDecision.SourceInstanceID)
	require.Equal(t, mustParseHash(t, torznabGazelleSourceHash), resp.Results[0].SearchDecision.SourceHash)
	require.Equal(t, "gazelle:hash", resp.Results[0].MatchReason)
	require.Contains(t, resp.Results[0].DownloadURL, "4242", "download URL should reference the gazelle torrent")
}

func TestSearchTorrentMatches_CallerDeadlineIsNotPartialSuccess(t *testing.T) {
	blockingTracker := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		<-r.Context().Done()
	}))
	t.Cleanup(blockingTracker.Close)

	svc, instanceID, clients := newTorznabGazelleFixture(t, "crossseed-torznab-cancel-gazelle", blockingTracker.URL)

	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	t.Cleanup(cancel)

	resp, err := svc.searchTorrentMatches(ctx, instanceID, torznabGazelleSourceHash, TorrentSearchOptions{}, torznabGazelleScope, clients)

	require.Error(t, err, "caller deadline expiry must not be reported as partial success")
	require.ErrorIs(t, err, context.DeadlineExceeded)
	require.Empty(t, resp.Results)
}

func TestSearchTorrentMatches_TraceExcludesGazelleFromFinalMatches(t *testing.T) {
	emptyFeed := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/xml")
		_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed"><channel><title>Empty</title></channel></rss>`))
	}))
	t.Cleanup(emptyFeed.Close)

	svc, instanceID, clients := newTorznabGazelleFixture(t, "crossseed-trace-gazelle-matches", emptyFeed.URL)

	resp, err := svc.searchTorrentMatches(context.Background(), instanceID, torznabGazelleSourceHash, TorrentSearchOptions{}, torznabGazelleScope, clients)

	require.NoError(t, err)
	require.NotNil(t, resp)
	require.Len(t, resp.Results, 1, "the gazelle match still reaches the response")
	require.NotNil(t, resp.DecisionTrace)
	require.Equal(t, 0, resp.DecisionTrace.FinalMatches, "no torznab candidate was accepted")
}

func slowGazelleClients(t *testing.T) (clients *gazelleClientSet, started <-chan struct{}, active *atomic.Int32) {
	t.Helper()
	prevTimeout := gazelleSearchTimeout
	gazelleSearchTimeout = 3 * time.Second
	t.Cleanup(func() { gazelleSearchTimeout = prevTimeout })
	prevFindMatch := findGazelleMatch
	findGazelleMatch = gazellemusic.FindMatch
	t.Cleanup(func() { findGazelleMatch = prevFindMatch })

	startedCh := make(chan struct{})
	var once sync.Once
	active = &atomic.Int32{}
	server := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		active.Add(1)
		defer active.Add(-1)
		once.Do(func() { close(startedCh) })
		<-r.Context().Done()
	}))
	t.Cleanup(server.Close)

	client := fakeGazelleClient("orpheus.network", server.URL, "ops-key")
	return &gazelleClientSet{byHost: map[string]*gazellemusic.Client{"orpheus.network": client}}, startedCh, active
}

func TestSearchTorrentMatches_SlowGazelleKeepsTorznabResults(t *testing.T) {
	var torznabSawGazelleWaiting atomic.Bool
	var gazelleStarted <-chan struct{}
	var gazelleActive *atomic.Int32
	tracker := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		select {
		case <-gazelleStarted:
		case <-time.After(5 * time.Second):
		}
		torznabSawGazelleWaiting.Store(gazelleActive.Load() > 0)
		w.Header().Set("Content-Type", "application/rss+xml")
		_, _ = fmt.Fprint(w, `<rss version="2.0"><channel><title>Generic</title><item><title>During - LMK (2024 WF)</title><guid>torznab-guid</guid><size>123</size><enclosure url="https://example.invalid/candidate.torrent" length="123" type="application/x-bittorrent" /></item></channel></rss>`)
	}))
	t.Cleanup(tracker.Close)

	svc, instanceID, _ := newTorznabGazelleFixture(t, "crossseed-slow-gazelle-torznab", tracker.URL)
	clients, started, active := slowGazelleClients(t)
	gazelleStarted, gazelleActive = started, active

	resp, err := svc.searchTorrentMatches(t.Context(), instanceID, torznabGazelleSourceHash, TorrentSearchOptions{}, torznabGazelleScope, clients)

	require.NoError(t, err)
	require.True(t, torznabSawGazelleWaiting.Load(), "Torznab must run while RED/OPS waits")
	require.Equal(t, GazelleReasonNoAnswer, gazelleLookupOf(t, resp.GazelleLookups, "orpheus.network").Reason)
	require.Len(t, resp.Results, 1)
	require.Equal(t, "torznab-guid", resp.Results[0].GUID)
	require.False(t, gazelleCooldownDue(resp.GazelleLookups, false), "a RED/OPS timeout must start no cooldown")
}

func TestSearchTorrentMatches_SlowGazelleOnlyReturnsEmptyResultWithNote(t *testing.T) {
	svc, instanceID, _ := newTorznabGazelleFixture(t, "crossseed-slow-gazelle-only", "http://127.0.0.1:1")
	clients, _, _ := slowGazelleClients(t)

	resp, err := svc.searchTorrentMatches(t.Context(), instanceID, torznabGazelleSourceHash, TorrentSearchOptions{}, searchScope{gazelle: gazelleAsks("orpheus.network")}, clients)

	require.NoError(t, err)
	require.Equal(t, GazelleReasonNoAnswer, gazelleLookupOf(t, resp.GazelleLookups, "orpheus.network").Reason)
	require.Empty(t, resp.Results)
	require.False(t, gazelleCooldownDue(resp.GazelleLookups, false))
}

func TestSearchTorrentMatches_CallerCancelDuringGazelleWaitIsAnError(t *testing.T) {
	const emptyFeed = `<rss version="2.0"><channel><title>Generic</title></channel></rss>`
	const matchFeed = `<rss version="2.0"><channel><title>Generic</title><item><title>During - LMK (2024 WF)</title><guid>torznab-guid</guid><size>123</size><enclosure url="https://example.invalid/candidate.torrent" length="123" type="application/x-bittorrent" /></item></channel></rss>`
	tests := []struct {
		name        string
		feed        string
		gazelleOnly bool
	}{
		{name: "no torznab indexer", gazelleOnly: true},
		{name: "torznab returns nothing", feed: emptyFeed},
		{name: "torznab returns a match", feed: matchFeed},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			torznabAnswered := make(chan struct{})
			var answerOnce sync.Once
			tracker := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", "application/rss+xml")
				_, _ = fmt.Fprint(w, tt.feed)
				answerOnce.Do(func() { close(torznabAnswered) })
			}))
			t.Cleanup(tracker.Close)

			svc, instanceID, _ := newTorznabGazelleFixture(t, "crossseed-cancel-gazelle-wait", tracker.URL)
			clients, started, _ := slowGazelleClients(t)
			gazelleSearchTimeout = time.Minute
			scope := torznabGazelleScope
			if tt.gazelleOnly {
				scope = searchScope{gazelle: gazelleAsks("orpheus.network")}
				answerOnce.Do(func() { close(torznabAnswered) })
			}

			ctx, cancel := context.WithCancel(t.Context())
			t.Cleanup(cancel)
			go func() {
				<-started
				<-torznabAnswered
				cancel()
			}()

			resp, err := svc.searchTorrentMatches(ctx, instanceID, torznabGazelleSourceHash, TorrentSearchOptions{}, scope, clients)

			require.ErrorIs(t, err, context.Canceled)
			require.Empty(t, resp.Results)
			require.Equal(t, GazelleReasonError, gazelleLookupOf(t, resp.GazelleLookups, "orpheus.network").Reason, "a canceled caller is not a timeout")
		})
	}
}

func TestSearchTorrentMatches_CallerDeadlineDuringGazelleWaitIsAnError(t *testing.T) {
	svc, instanceID, _ := newTorznabGazelleFixture(t, "crossseed-deadline-gazelle-wait", "http://127.0.0.1:1")
	clients, _, _ := slowGazelleClients(t)
	gazelleSearchTimeout = time.Minute

	ctx, cancel := context.WithTimeout(t.Context(), 500*time.Millisecond)
	t.Cleanup(cancel)

	resp, _ := svc.searchTorrentMatches(ctx, instanceID, torznabGazelleSourceHash, TorrentSearchOptions{}, searchScope{gazelle: gazelleAsks("orpheus.network")}, clients)

	require.NotNil(t, resp)
	require.Equal(t, GazelleReasonError, gazelleLookupOf(t, resp.GazelleLookups, "orpheus.network").Reason, "a caller that runs out of time is not a site that did not answer")
}

func TestSearchTorrentMatches_GazelleServerErrorGivesItsStatus(t *testing.T) {
	svc, instanceID, _ := newTorznabGazelleFixture(t, "crossseed-gazelle-server-error", "http://127.0.0.1:1")
	prevFindMatch := findGazelleMatch
	findGazelleMatch = gazellemusic.FindMatch
	t.Cleanup(func() { findGazelleMatch = prevFindMatch })
	site := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
		_, _ = w.Write([]byte("<html><body>Bad gateway</body></html>"))
	}))
	t.Cleanup(site.Close)
	clients := &gazelleClientSet{byHost: map[string]*gazellemusic.Client{"orpheus.network": fakeGazelleClient("orpheus.network", site.URL, "ops-key")}}

	resp, err := svc.searchTorrentMatches(t.Context(), instanceID, torznabGazelleSourceHash, TorrentSearchOptions{}, searchScope{gazelle: gazelleAsks("orpheus.network")}, clients)

	require.NoError(t, err)
	lookup := gazelleLookupOf(t, resp.GazelleLookups, "orpheus.network")
	require.Equal(t, GazelleFailed, lookup.Status)
	require.Equal(t, GazelleReasonServerError, lookup.Reason)
	require.Equal(t, http.StatusBadGateway, lookup.HTTPStatus)
	require.NotContains(t, lookup.Detail, "<html>")
}
