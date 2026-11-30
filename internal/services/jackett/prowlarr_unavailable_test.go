// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package jackett

import (
	jsonv2 "encoding/json/v2"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/pkg/releases"
)

type fakeProwlarr struct {
	mu          sync.Mutex
	disabled    map[int]time.Time
	limited     bool
	statusFails bool
	statusGate  chan struct{}
	statusRead  chan struct{}
	searches    int
	downloads   int
	statusReads int
}

type fakeIndexerStatus struct {
	ID           int        `json:"id"`
	IndexerID    int        `json:"indexerId"`
	DisabledTill *time.Time `json:"disabledTill"`
}

func newFakeProwlarr() *fakeProwlarr {
	return &fakeProwlarr{disabled: make(map[int]time.Time)}
}

func (f *fakeProwlarr) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/api/v1/indexerstatus" {
		f.serveStatus(w)
		return
	}

	f.mu.Lock()
	defer f.mu.Unlock()

	rest, _ := strings.CutPrefix(r.URL.Path, "/api/v1/indexer/")
	idText, action, _ := strings.Cut(rest, "/")
	id, _ := strconv.Atoi(idText)
	if action == "newznab" {
		f.searches++
	} else {
		f.downloads++
	}
	if till, off := f.disabled[id]; off {
		w.Header().Set("Retry-After", strconv.Itoa(int(time.Until(till).Seconds())))
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?><error code="429" description="Indexer is disabled till ` + till.Format(time.RFC3339) + ` due to recent failures."/>`))
		return
	}
	if f.limited {
		w.Header().Set("Retry-After", "120")
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?><error code="429" description="User configurable Indexer Query Limit of 10 in last 1 hour(s) reached."/>`))
		return
	}
	_, _ = w.Write([]byte(`<rss version="2.0"><channel><title>Synthetic</title></channel></rss>`))
}

func (f *fakeProwlarr) serveStatus(w http.ResponseWriter) {
	f.mu.Lock()
	f.statusReads++
	fails, gate, started := f.statusFails, f.statusGate, f.statusRead
	entries := make([]fakeIndexerStatus, 0, len(f.disabled))
	for id, till := range f.disabled {
		entries = append(entries, fakeIndexerStatus{ID: id + 100, IndexerID: id, DisabledTill: &till})
	}
	f.mu.Unlock()

	if started != nil {
		started <- struct{}{}
	}
	if gate != nil {
		<-gate
	}
	if fails {
		http.Error(w, "boom", http.StatusInternalServerError)
		return
	}
	_ = jsonv2.MarshalWrite(w, entries)
}

func (f *fakeProwlarr) set(change func(f *fakeProwlarr)) {
	f.mu.Lock()
	defer f.mu.Unlock()
	change(f)
}

func (f *fakeProwlarr) counts() (searches, downloads, statusReads int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.searches, f.downloads, f.statusReads
}

type fakeHosts map[string]http.Handler

func (h fakeHosts) RoundTrip(r *http.Request) (*http.Response, error) {
	recorder := httptest.NewRecorder()
	h[r.URL.Host].ServeHTTP(recorder, r)
	return recorder.Result(), nil
}

func useFakeHosts(t *testing.T, hosts fakeHosts) {
	t.Helper()
	transport := http.DefaultTransport
	t.Cleanup(func() { http.DefaultTransport = transport })
	http.DefaultTransport = hosts
}

func prowlarrTestIndexer(id int, host string, prowlarrID int) *models.TorznabIndexer {
	return &models.TorznabIndexer{
		ID: id, Name: "Synthetic " + strconv.Itoa(id), BaseURL: "http://" + host,
		Backend: models.TorznabBackendProwlarr, IndexerID: strconv.Itoa(prowlarrID), Enabled: true,
		Capabilities: []string{"search"},
		Categories:   []models.TorznabIndexerCategory{{CategoryID: 2000, CategoryName: "Movies"}, {CategoryID: 5000, CategoryName: "TV"}},
	}
}

func newProwlarrTestService(t *testing.T, indexers ...*models.TorznabIndexer) *Service {
	t.Helper()
	service := newService(&mockTorznabIndexerStore{indexers: indexers}, releases.DefaultParser, WithSearchHistory(10))
	t.Cleanup(service.slots.stop)
	t.Cleanup(service.searchScheduler.Stop)
	return service
}

func searchIndexer(t *testing.T, service *Service, indexerID int) error {
	t.Helper()
	done := make(chan error, 1)
	require.NoError(t, service.SearchGeneric(t.Context(), &TorznabSearchRequest{
		Query:         "synthetic",
		IndexerIDs:    []int{indexerID},
		CacheMode:     CacheModeBypass,
		OnAllComplete: func(_ *SearchResponse, err error) { done <- err },
	}))
	return <-done
}

func activityWaits(t *testing.T, service *Service) []IndexerCooldownStatus {
	t.Helper()
	status, err := service.GetActivityStatus(t.Context())
	require.NoError(t, err)
	return status.CooldownIndexers
}

func countWarnings(t *testing.T, message string) *atomic.Int32 {
	t.Helper()
	var count atomic.Int32
	original := log.Logger
	log.Logger = original.Hook(zerolog.HookFunc(func(_ *zerolog.Event, level zerolog.Level, msg string) {
		if level == zerolog.WarnLevel && msg == message {
			count.Add(1)
		}
	}))
	t.Cleanup(func() { log.Logger = original })
	return &count
}

func TestProwlarrIndexerOnTheStatusListIsUnavailableUntilProwlarrDropsIt(t *testing.T) {
	fake := newFakeProwlarr()
	useFakeHosts(t, fakeHosts{"prowlarr.test": fake})
	synctest.Test(t, func(t *testing.T) {
		indexer := prowlarrTestIndexer(1, "prowlarr.test", 11)
		service := newProwlarrTestService(t, indexer)
		till := time.Now().Add(24 * time.Hour).Truncate(time.Second)
		fake.set(func(f *fakeProwlarr) { f.disabled[11] = till })

		var waitErr *RateLimitError
		require.ErrorAs(t, searchIndexer(t, service, indexer.ID), &waitErr)
		assert.Equal(t, WaitProwlarrUnavailable, waitErr.Kind)
		assert.True(t, waitErr.RetryAt.Equal(till))
		require.ErrorAs(t, searchIndexer(t, service, indexer.ID), &waitErr)
		_, err := service.DownloadTorrent(t.Context(), TorrentDownloadRequest{IndexerID: indexer.ID, DownloadURL: "http://prowlarr.test/api/v1/indexer/11/download?link=x"})
		require.ErrorAs(t, err, &waitErr)
		assert.Equal(t, WaitProwlarrUnavailable, waitErr.Kind)
		history, err := service.GetSearchHistory(t.Context(), 1)
		require.NoError(t, err)
		require.Len(t, history.Entries, 1)
		require.NotNil(t, history.Entries[0].Wait)
		assert.Equal(t, WaitProwlarrUnavailable, history.Entries[0].Wait.Kind)
		assert.True(t, history.Entries[0].Wait.Until.Equal(till))
		searches, downloads, _ := fake.counts()
		assert.Equal(t, 1, searches, "a search went to an indexer that is Unavailable in Prowlarr")
		assert.Equal(t, 0, downloads, "a download went to an indexer that is Unavailable in Prowlarr")

		waits := activityWaits(t, service)
		require.Len(t, waits, 1)
		assert.Equal(t, WaitProwlarrUnavailable, waits[0].Kind)
		assert.Equal(t, []string{rateLimitScopeQuery, rateLimitScopeGrab}, waits[0].Scopes)
		assert.True(t, waits[0].CooldownEnd.Equal(till))

		later := till.Add(6 * time.Hour)
		fake.set(func(f *fakeProwlarr) { f.disabled[11] = later })
		time.Sleep(prowlarrStatusInterval)
		synctest.Wait()
		waits = activityWaits(t, service)
		require.Len(t, waits, 1)
		assert.True(t, waits[0].CooldownEnd.Equal(later), "the end time did not follow Prowlarr")

		fake.set(func(f *fakeProwlarr) { delete(f.disabled, 11) })
		time.Sleep(prowlarrStatusInterval)
		synctest.Wait()
		assert.Empty(t, activityWaits(t, service))
		require.NoError(t, searchIndexer(t, service, indexer.ID))
		searches, _, reads := fake.counts()
		assert.Equal(t, 2, searches)

		time.Sleep(5 * prowlarrStatusInterval)
		synctest.Wait()
		_, _, readsLater := fake.counts()
		assert.Equal(t, reads, readsLater, "qui read the status list with no indexer unavailable")
	})
}

func TestProwlarrStatusReadCoversOneServerOnly(t *testing.T) {
	first, second := newFakeProwlarr(), newFakeProwlarr()
	useFakeHosts(t, fakeHosts{"prowlarr-a.test": first, "prowlarr-b.test": second})
	synctest.Test(t, func(t *testing.T) {
		onFirst := prowlarrTestIndexer(1, "prowlarr-a.test", 5)
		alsoOnFirst := prowlarrTestIndexer(2, "prowlarr-a.test", 6)
		onSecond := prowlarrTestIndexer(3, "prowlarr-b.test", 5)
		service := newProwlarrTestService(t, onFirst, alsoOnFirst, onSecond)
		till := time.Now().Add(time.Hour)
		first.set(func(f *fakeProwlarr) { f.disabled[5], f.disabled[6] = till, till })
		second.set(func(f *fakeProwlarr) { f.disabled[5] = till })
		for _, indexer := range []*models.TorznabIndexer{onFirst, alsoOnFirst, onSecond} {
			require.Error(t, searchIndexer(t, service, indexer.ID))
		}
		_, _, firstReads := first.counts()

		first.set(func(f *fakeProwlarr) { delete(f.disabled, 5) })
		time.Sleep(prowlarrStatusInterval)
		synctest.Wait()

		waits := activityWaits(t, service)
		require.Len(t, waits, 2)
		assert.Equal(t, []int{alsoOnFirst.ID, onSecond.ID}, []int{waits[0].IndexerID, waits[1].IndexerID})
		_, _, firstReadsLater := first.counts()
		assert.Equal(t, firstReads+1, firstReadsLater, "one read each minute must cover every indexer of the server")
	})
}

func TestProwlarr429OffTheStatusList(t *testing.T) {
	tests := []struct {
		name         string
		statusFails  bool
		download     bool
		wantKind     WaitKind
		wantScope    string
		wantWarnings int32
	}{
		{name: "download 429 keeps the grab cooldown", download: true, wantKind: WaitRateLimit, wantScope: rateLimitScopeGrab},
		{name: "failed status read keeps the rate limit", statusFails: true, wantKind: WaitRateLimit, wantScope: rateLimitScopeQuery, wantWarnings: 1},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			fake := newFakeProwlarr()
			fake.limited, fake.statusFails = true, tt.statusFails
			useFakeHosts(t, fakeHosts{"prowlarr.test": fake})
			warnings := countWarnings(t, "Could not read Prowlarr's indexer status list")
			synctest.Test(t, func(t *testing.T) {
				indexer := prowlarrTestIndexer(1, "prowlarr.test", 3)
				service := newProwlarrTestService(t, indexer)
				start := time.Now()

				var err error
				if tt.download {
					_, err = service.DownloadTorrent(t.Context(), TorrentDownloadRequest{IndexerID: indexer.ID, DownloadURL: "http://prowlarr.test/api/v1/indexer/3/download?link=x"})
				} else {
					err = searchIndexer(t, service, indexer.ID)
				}
				var waitErr *RateLimitError
				require.ErrorAs(t, err, &waitErr)
				assert.Equal(t, tt.wantKind, waitErr.Kind)
				assert.Equal(t, tt.wantScope, waitErr.Scope)
				assert.WithinDuration(t, start.Add(2*time.Minute), waitErr.RetryAt, time.Second)
				waits := activityWaits(t, service)
				require.Len(t, waits, 1)
				assert.Equal(t, tt.wantKind, waits[0].Kind)
				assert.Equal(t, []string{tt.wantScope}, waits[0].Scopes)

				_, _, reads := fake.counts()
				time.Sleep(3 * prowlarrStatusInterval)
				synctest.Wait()
				_, _, readsLater := fake.counts()
				assert.Equal(t, 1, reads)
				assert.Equal(t, reads, readsLater, "a wait that is not Unavailable in Prowlarr started the reads every minute")
			})
			assert.Equal(t, tt.wantWarnings, warnings.Load())
		})
	}
}

func TestJackettAndNative429ReadNoProwlarrStatus(t *testing.T) {
	for _, backend := range []models.TorznabBackend{models.TorznabBackendJackett, models.TorznabBackendNative} {
		t.Run(string(backend), func(t *testing.T) {
			fake := newFakeProwlarr()
			fake.disabled[11] = time.Now().Add(time.Hour)
			useFakeHosts(t, fakeHosts{"prowlarr.test": fake})
			slots := newRequestSlots(time.Minute, &mockTorznabIndexerStore{}, nil)
			t.Cleanup(slots.stop)
			indexer := &models.TorznabIndexer{ID: 1, Backend: backend, BaseURL: "http://prowlarr.test", IndexerID: "11"}

			retryAt := answer429(t, slots, indexer, requestSearch, "30")
			var waitErr *RateLimitError
			_, _, err := slots.tryAcquire(indexer, requestSearch)
			require.ErrorAs(t, err, &waitErr)
			assert.Equal(t, WaitRateLimit, waitErr.Kind)
			assert.True(t, waitErr.RetryAt.Equal(retryAt))
			_, _, reads := fake.counts()
			assert.Zero(t, reads, "a 429 from a %s indexer read Prowlarr's status list", backend)
		})
	}
}

type basicAuthStore struct {
	*mockTorznabIndexerStore
	password *atomic.Pointer[string]
}

func (s basicAuthStore) GetDecryptedBasicPassword(*models.TorznabIndexer) (string, error) {
	return *s.password.Load(), nil
}

func TestNewBasicAuthPasswordReadsTheStatusListAfterAnEdit(t *testing.T) {
	fake := newFakeProwlarr()
	var password atomic.Pointer[string]
	password.Store(new("old"))
	proxy := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, pass, ok := r.BasicAuth(); !ok || pass != *password.Load() {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		fake.ServeHTTP(w, r)
	})
	useFakeHosts(t, fakeHosts{"prowlarr.test": proxy})
	synctest.Test(t, func(t *testing.T) {
		indexer := prowlarrTestIndexer(1, "prowlarr.test", 11)
		indexer.BasicUsername = new("user")
		service := newService(basicAuthStore{mockTorznabIndexerStore: &mockTorznabIndexerStore{indexers: []*models.TorznabIndexer{indexer}}, password: &password}, releases.DefaultParser)
		t.Cleanup(service.slots.stop)
		t.Cleanup(service.searchScheduler.Stop)
		fake.set(func(f *fakeProwlarr) { f.disabled[11] = time.Now().Add(24 * time.Hour) })
		var waitErr *RateLimitError
		require.ErrorAs(t, searchIndexer(t, service, indexer.ID), &waitErr)
		require.Equal(t, WaitProwlarrUnavailable, waitErr.Kind)

		password.Store(new("new"))
		service.ForgetUnavailableInProwlarr(indexer.ID)
		_, err := service.SyncIndexerCaps(t.Context(), indexer.ID)
		require.ErrorAs(t, err, &waitErr)
		require.Equal(t, WaitProwlarrUnavailable, waitErr.Kind)

		fake.set(func(f *fakeProwlarr) { delete(f.disabled, 11) })
		time.Sleep(prowlarrStatusInterval)
		synctest.Wait()
		assert.Empty(t, activityWaits(t, service), "the reads every minute kept the old Basic Auth password")
	})
}

func TestUnavailableInProwlarrKeepsAnEarlierDownloadCooldown(t *testing.T) {
	fake := newFakeProwlarr()
	fake.limited = true
	useFakeHosts(t, fakeHosts{"prowlarr.test": fake})
	synctest.Test(t, func(t *testing.T) {
		indexer := prowlarrTestIndexer(1, "prowlarr.test", 11)
		service := newProwlarrTestService(t, indexer)
		download := func() error {
			_, err := service.DownloadTorrent(t.Context(), TorrentDownloadRequest{IndexerID: indexer.ID, DownloadURL: "http://prowlarr.test/api/v1/indexer/11/download?link=x"})
			return err
		}
		var waitErr *RateLimitError
		require.ErrorAs(t, download(), &waitErr)
		grabUntil := waitErr.RetryAt

		fake.set(func(f *fakeProwlarr) { f.limited, f.disabled[11] = false, time.Now().Add(24*time.Hour) })
		require.ErrorAs(t, searchIndexer(t, service, indexer.ID), &waitErr)
		require.Equal(t, WaitProwlarrUnavailable, waitErr.Kind)

		fake.set(func(f *fakeProwlarr) { delete(f.disabled, 11) })
		time.Sleep(prowlarrStatusInterval)
		synctest.Wait()
		require.ErrorAs(t, download(), &waitErr)
		assert.Equal(t, WaitRateLimit, waitErr.Kind)
		assert.True(t, waitErr.RetryAt.Equal(grabUntil))
		_, downloads, _ := fake.counts()
		assert.Equal(t, 1, downloads, "a download went out before the Retry-After of the earlier download 429")
	})
}
