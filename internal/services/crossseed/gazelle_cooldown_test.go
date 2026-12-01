// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
	"github.com/autobrr/qui/internal/testutil"
)

type siteRequest struct {
	at     time.Time
	action string
	query  string
}

type cooldownSite struct {
	mu       sync.Mutex
	requests []siteRequest
	answer   func(req siteRequest, w http.ResponseWriter)
}

func newCooldownSite(answer func(req siteRequest, w http.ResponseWriter)) *cooldownSite {
	return &cooldownSite{answer: answer}
}

func (s *cooldownSite) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	req := siteRequest{at: time.Now(), action: r.URL.Query().Get("action"), query: r.URL.Query().Get("filelist")}
	s.mu.Lock()
	s.requests = append(s.requests, req)
	s.mu.Unlock()
	s.answer(req, w)
}

func (s *cooldownSite) seen() []siteRequest {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]siteRequest(nil), s.requests...)
}

func refuseFor(w http.ResponseWriter, wait time.Duration) {
	w.Header().Set("Retry-After", strconv.Itoa(int(wait/time.Second)))
	w.WriteHeader(http.StatusTooManyRequests)
	_, _ = w.Write([]byte(`{"status":"failure","error":"Rate limit exceeded"}`))
}

func answerOrpheus(req siteRequest, w http.ResponseWriter) {
	switch req.action {
	case "browse":
		_, _ = fmt.Fprintf(w, `{"status":"success","response":{"results":[{"groupId":3,"groupName":%q,"torrents":[{"torrentId":42,"size":123}]}]}}`, gazelleSeamName)
	case "download":
		_, _ = w.Write([]byte("d4:infod6:lengthi123e4:name4:testee"))
	default:
		_, _ = w.Write([]byte(`{"status":"success","response":{}}`))
	}
}

func refuseIndexCallsFor(wait time.Duration) func(req siteRequest, w http.ResponseWriter) {
	return func(req siteRequest, w http.ResponseWriter) {
		if req.action == "index" {
			refuseFor(w, wait)
			return
		}
		answerOrpheus(req, w)
	}
}

func orpheusOnly() *models.CrossSeedAutomationSettings {
	return &models.CrossSeedAutomationSettings{GazelleEnabled: true, OrpheusAPIKey: "ops-key"}
}

type gazelleCooldownRig struct {
	svc       *Service
	settings  *models.CrossSeedAutomationSettings
	injection *injectionStandIn
	source    qbt.Torrent
}

func newGazelleCooldownRig(t *testing.T, site *cooldownSite) *gazelleCooldownRig {
	t.Helper()
	settings := orpheusOnly()
	svc := newGazelleSeamService(t, otherTracker, settings, nil)
	findGazelleMatch = gazellemusic.FindMatch
	svc.gazelleSlots = gazellemusic.NewRequestSlots()
	svc.gazelleRoute = fakeGazelleRoute("http://ops.test", testutil.ServeInProcess(site))
	injection := newInjectionStandIn(func(context.Context, *CrossSeedRequest) (*CrossSeedResponse, error) {
		return &CrossSeedResponse{Success: true}, nil
	})
	svc.injection = injection
	return &gazelleCooldownRig{
		svc:       svc,
		settings:  settings,
		injection: injection,
		source:    qbt.Torrent{Hash: gazelleSeamHash, Name: gazelleSeamName, Size: 123, Progress: 1, Tracker: otherTracker},
	}
}

func (r *gazelleCooldownRig) refuseKeyCheck(t *testing.T) time.Time {
	t.Helper()
	warning, passed, err := r.svc.CheckGazelleKeys(t.Context(), r.settings)
	require.NoError(t, err)
	require.Empty(t, passed)
	require.Contains(t, warning, "could not check the OPS API key")
	return time.Now()
}

func (r *gazelleCooldownRig) completionSearch(ctx context.Context) error {
	return r.svc.executeCompletionSearch(ctx, gazelleSeamInstanceID, &r.source, r.settings, &models.InstanceCrossSeedCompletionSettings{InstanceID: gazelleSeamInstanceID, Enabled: true})
}

func requestsOf(requests []siteRequest, action string) []siteRequest {
	var out []siteRequest
	for _, req := range requests {
		if req.action == action {
			out = append(out, req)
		}
	}
	return out
}

func TestCompletionSearchWaitsOutAShortCooldownThenMatches(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		site := newCooldownSite(refuseIndexCallsFor(10 * time.Second))
		rig := newGazelleCooldownRig(t, site)
		refusedAt := rig.refuseKeyCheck(t)

		require.NoError(t, rig.completionSearch(t.Context()))

		browses := requestsOf(site.seen(), "browse")
		require.Len(t, browses, 1)
		require.Equal(t, 10*time.Second, browses[0].at.Sub(refusedAt), "the lookup must go when the cooldown ends")
		require.Len(t, rig.injection.requests, 1, "the match must be added")
		require.Len(t, requestsOf(site.seen(), "download"), 1)
	})
}

func TestCompletionSearchDownloadWaitsOutACooldownUnderAMinute(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		browseArrived, releaseBrowse := make(chan struct{}), make(chan struct{})
		site := newCooldownSite(func(req siteRequest, w http.ResponseWriter) {
			if req.action == "browse" {
				close(browseArrived)
				<-releaseBrowse
			}
			refuseIndexCallsFor(50*time.Second)(req, w)
		})
		rig := newGazelleCooldownRig(t, site)
		done := make(chan error, 1)
		go func() { done <- rig.completionSearch(t.Context()) }()
		<-browseArrived
		refusedAt := rig.refuseKeyCheck(t)
		close(releaseBrowse)
		require.NoError(t, <-done)

		downloads := requestsOf(site.seen(), "download")
		require.Len(t, downloads, 1)
		require.Equal(t, 50*time.Second, downloads[0].at.Sub(refusedAt), "the download must go when the cooldown ends")
		require.Len(t, rig.injection.requests, 1, "the match must be added after the cooldown")
	})
}

func TestLookupWhoseCooldownOutlastsTheSearchLimitFails(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		site := newCooldownSite(refuseIndexCallsFor(time.Minute))
		rig := newGazelleCooldownRig(t, site)
		rig.refuseKeyCheck(t)

		started := time.Now()
		resp, err := rig.svc.SearchTorrentMatches(t.Context(), gazelleSeamInstanceID, mustParseHash(t, gazelleSeamHash), TorrentSearchOptions{})

		require.NoError(t, err)
		require.Zero(t, time.Since(started), "the lookup must fail at once, not wait for its 45 seconds to run out")
		lookup := gazelleLookupOf(t, resp.GazelleLookups, "orpheus.network")
		require.Equal(t, GazelleFailed, lookup.Status)
		require.Equal(t, GazelleReasonError, lookup.Reason)
		require.Contains(t, lookup.Detail, "Orpheus is rate limited until")
		require.False(t, gazelleCooldownDue(resp.GazelleLookups, false), "a rate-limited lookup writes no RED/OPS stamp")
		require.Len(t, site.seen(), 1, "only the refused key check reached the site")
	})
}

func TestSearchDialogAddFailsAtOnceDuringACooldown(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		site := newCooldownSite(refuseIndexCallsFor(10 * time.Second))
		rig := newGazelleCooldownRig(t, site)
		resp, err := rig.svc.SearchTorrentMatches(t.Context(), gazelleSeamInstanceID, mustParseHash(t, gazelleSeamHash), TorrentSearchOptions{})
		require.NoError(t, err)
		require.Len(t, resp.Results, 1)
		match := resp.Results[0]
		rig.refuseKeyCheck(t)

		started := time.Now()
		applied, err := rig.svc.ApplyTorrentSearchResults(t.Context(), gazelleSeamInstanceID, mustParseHash(t, gazelleSeamHash), &ApplyTorrentSearchRequest{
			Selections: []TorrentSearchSelection{{IndexerID: match.IndexerID, DownloadURL: match.DownloadURL, Title: match.Title}},
		})

		require.NoError(t, err)
		require.Zero(t, time.Since(started), "the Add must not wait out the cooldown")
		require.Len(t, applied.Results, 1)
		require.False(t, applied.Results[0].Success)
		require.Contains(t, applied.Results[0].Error, "Orpheus is rate limited until")
		require.Empty(t, requestsOf(site.seen(), "download"))
		require.Empty(t, rig.injection.requests)
	})
}

func TestKeyCheckDuringACooldownSendsNothingAndWarns(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		site := newCooldownSite(refuseIndexCallsFor(10 * time.Second))
		rig := newGazelleCooldownRig(t, site)
		rig.refuseKeyCheck(t)

		warning, passed, err := rig.svc.CheckGazelleKeys(t.Context(), rig.settings)

		require.NoError(t, err, "a busy site must not make the key look rejected")
		require.Empty(t, passed)
		require.Contains(t, warning, "could not check the OPS API key")
		require.Len(t, site.seen(), 1, "the key check during the cooldown sent nothing")
	})
}

func TestCompletionSearchAndLibraryScanTakeTurnsAtTheSiteSlot(t *testing.T) {
	const pace = 400 * time.Millisecond
	label := func(file string) string { return strings.TrimSuffix(path.Base(file), ".flac") }

	var answered atomic.Bool
	site := newCooldownSite(func(_ siteRequest, w http.ResponseWriter) {
		if answered.CompareAndSwap(false, true) {
			refuseFor(w, time.Second)
			return
		}
		_, _ = w.Write([]byte(`{"status":"success","response":{"results":[]}}`))
	})
	server := httptest.NewServer(site)
	t.Cleanup(server.Close)

	torrents := make([]qbt.Torrent, 0, 5)
	filesByHash := map[string]qbt.TorrentFiles{}
	for i, name := range []string{"scan1", "scan2", "scan3", "scan4", "completion"} {
		torrent := qbt.Torrent{Hash: fmt.Sprintf("%040x", 100+i), Name: "Album " + name, Progress: 1, Size: 123, AddedOn: int64(i + 1), Tracker: otherTracker}
		torrents = append(torrents, torrent)
		filesByHash[torrent.Hash] = qbt.TorrentFiles{{Name: torrent.Name + "/" + name + ".flac", Size: 123}}
	}
	svc, state := newSearchRunLoopFixture(t, "crossseed-gazelle-slot-turns", &hashFilteringSyncManager{gazelleSkipHashSyncManager{torrents: torrents, filesByHash: filesByHash}})
	settings := orpheusOnly()
	_, err := svc.automationStore.UpsertSettings(t.Context(), settings)
	require.NoError(t, err)
	svc.settingsSource = fixedSettings{settings: settings}
	svc.gazelleSlots = gazellemusic.NewRequestSlotsEvery(pace)
	svc.gazelleRoute = fakeGazelleRoute(server.URL, http.DefaultTransport)
	state.gazelleClients = &gazelleClientSet{byHost: map[string]*gazellemusic.Client{"orpheus.network": svc.newGazelleClient(mustGazelleSite(t, "orpheus.network"), "ops-key")}}
	state.opts.SpecificHashes = []string{torrents[0].Hash, torrents[1].Hash, torrents[2].Hash, torrents[3].Hash}

	var (
		mu      sync.Mutex
		arrived []string
	)
	scan2Queued := make(chan struct{})
	completionQueued := make(chan struct{})
	findGazelleMatch = func(ctx context.Context, client *gazellemusic.Client, torrentBytes []byte, files map[string]int64, total int64) (*gazellemusic.Match, error) {
		var name string
		for file := range files {
			name = label(file)
		}
		mu.Lock()
		arrived = append(arrived, name)
		mu.Unlock()
		switch name {
		case "scan2":
			ctx = slotQueueProbe{Context: ctx, queued: sync.OnceFunc(func() { close(scan2Queued) })}
		case "completion":
			ctx = slotQueueProbe{Context: ctx, queued: sync.OnceFunc(func() { close(completionQueued) })}
		case "scan3":
			<-completionQueued
		}
		return gazellemusic.FindMatch(ctx, client, torrentBytes, files, total)
	}

	completionDone := make(chan error, 1)
	go func() {
		<-scan2Queued
		completion := torrents[4]
		completionDone <- svc.executeCompletionSearch(t.Context(), state.opts.InstanceID, &completion, settings, &models.InstanceCrossSeedCompletionSettings{InstanceID: state.opts.InstanceID, Enabled: true})
	}()
	runSearchLoopToCompletion(t, svc, state)
	require.NoError(t, <-completionDone)

	seen := site.seen()
	order := make([]string, len(seen))
	for i, req := range seen {
		order[i] = req.query
	}
	want := []string{"scan1", "scan2", "completion", "scan3", "scan4"}
	require.Equal(t, want, arrived, "the order in which the lookups asked for the slot")
	require.Equal(t, want, order, "the site must see the requests in the order they asked for the slot")
	require.GreaterOrEqual(t, seen[1].at.Sub(seen[0].at), time.Second, "a request went during the cooldown")
	for i := 2; i < len(seen); i++ {
		gap := seen[i].at.Sub(seen[i-1].at)
		require.GreaterOrEqual(t, gap, pace-50*time.Millisecond, "requests %d and %d are closer than the pace", i-1, i)
	}
}

type slotQueueProbe struct {
	context.Context
	queued func()
}

func (c slotQueueProbe) Deadline() (time.Time, bool) {
	c.queued()
	return c.Context.Deadline()
}
