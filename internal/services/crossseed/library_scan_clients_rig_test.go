// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/go-torrent/bencode"
	"github.com/autobrr/go-torrent/metainfo"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseedroute"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/services/systemnotice"
	"github.com/autobrr/qui/internal/testutil"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

type scanClient struct {
	*qbtstub.Server
	id       int
	name     string
	savePath string
	offline  atomic.Bool
	requests atomic.Int32
	failOnce atomic.Pointer[func()]
	loseAdd  atomic.Bool
}

func (c *scanClient) serve(w http.ResponseWriter, r *http.Request) {
	c.requests.Add(1)
	if c.offline.Load() || strings.HasSuffix(r.URL.Path, "/torrents/add") && c.loseAdd.CompareAndSwap(true, false) {
		panic(http.ErrAbortHandler)
	}
	if then := c.failOnce.Swap(nil); then != nil {
		(*then)()
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	if strings.HasSuffix(r.URL.Path, "/app/getDirectoryContent") {
		entries, err := os.ReadDir(filepath.FromSlash(r.URL.Query().Get("dirPath")))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		names := make([]string, 0, len(entries))
		for _, entry := range entries {
			names = append(names, path.Join(r.URL.Query().Get("dirPath"), entry.Name()))
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(names)
		return
	}
	c.Config.Handler.ServeHTTP(w, r)
}

type scanSync struct {
	*qbittorrent.SyncManager
	reading func(instanceID int) error
	listing func(instanceID int, forScope bool) error
	lookup  func() error
}

func (s *scanSync) GetTorrentRefsFresh(ctx context.Context, instanceID int, filter qbittorrent.TorrentRefFilter) ([]*qbt.Torrent, error) {
	if s.lookup != nil {
		return nil, s.lookup()
	}
	return s.SyncManager.GetTorrentRefsFresh(ctx, instanceID, filter)
}

func (s *scanSync) GetTorrentFilesBatch(ctx context.Context, instanceID int, hashes []string, read qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error) {
	if s.listing != nil {
		if err := s.listing(instanceID, read.Failures); err != nil {
			return nil, err
		}
	}
	return s.SyncManager.GetTorrentFilesBatch(ctx, instanceID, hashes, read)
}

func (s *scanSync) GetTorrentRefs(ctx context.Context, instanceID int, filter qbittorrent.TorrentRefFilter) ([]*qbt.Torrent, error) {
	if s.reading != nil {
		if err := s.reading(instanceID); err != nil {
			return nil, err
		}
	}
	return s.SyncManager.GetTorrentRefs(ctx, instanceID, filter)
}

type offer struct {
	size int
	data []byte
	hash string
}

type scanSite struct {
	mu        sync.Mutex
	offers    map[string]offer
	labels    []string
	searched  []string
	onRequest map[string]func()
	rejectKey atomic.Bool
}

func (s *scanSite) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	switch query.Get("action") {
	case "browse":
		label := strings.TrimSuffix(path.Base(query.Get("filelist")), ".flac")
		s.mu.Lock()
		s.searched = append(s.searched, label)
		then := s.onRequest[label]
		delete(s.onRequest, label)
		found, ok := s.offers[label]
		id := slices.Index(s.labels, label) + 1
		s.mu.Unlock()
		if then != nil {
			then()
		}
		if s.rejectKey.Load() {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if !ok {
			_, _ = w.Write([]byte(`{"status":"success","response":{"results":[]}}`))
			return
		}
		_, _ = fmt.Fprintf(w, `{"status":"success","response":{"results":[{"groupId":%d,"groupName":%q,"torrents":[{"torrentId":%d,"size":%d}]}]}}`, id, label, id, found.size)
	case "download":
		id, _ := strconv.Atoi(query.Get("id"))
		s.mu.Lock()
		label := s.labels[id-1]
		data := s.offers[label].data
		then := s.onRequest["download "+label]
		s.mu.Unlock()
		if then != nil {
			then()
		}
		_, _ = w.Write(data)
	case "torrent":
		_, _ = w.Write([]byte(`{"status":"failure","error":"bad hash parameter"}`))
	default:
		_, _ = w.Write([]byte(`{"status":"success","response":{}}`))
	}
}

func (s *scanSite) during(label string, then func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.onRequest == nil {
		s.onRequest = map[string]func(){}
	}
	s.onRequest[label] = then
}

type clientsRig struct {
	*scheduleFixture
	t        *testing.T
	dir      string
	pool     *qbittorrent.ClientPool
	stores   *models.InstanceStore
	routes   *models.CrossSeedRouteStore
	sync     *scanSync
	site     *scanSite
	clients  map[string]*scanClient
	settings *models.CrossSeedSearchSettings
	parts    Parts
}

func newClientsRig(t *testing.T, names ...string) *clientsRig {
	t.Helper()
	return newClientsRigOn(t, testdb.NewMigratedSQLite(t, "library-scan-clients"), names...)
}

func newClientsRigOn(t *testing.T, db *database.DB, names ...string) *clientsRig {
	t.Helper()
	r := &clientsRig{
		t: t, dir: t.TempDir(), clients: map[string]*scanClient{}, settings: models.DefaultCrossSeedSearchSettings(),
		site: &scanSite{offers: map[string]offer{}},
	}
	r.settings.GazelleSites = []string{opsHost}
	r.settings.ScheduleMaxSearches = 50
	store, err := models.NewCrossSeedStore(db, make([]byte, 32))
	require.NoError(t, err)
	_, err = store.UpsertSettings(t.Context(), &models.CrossSeedAutomationSettings{GazelleEnabled: true, OrpheusAPIKey: "ops-key"})
	require.NoError(t, err)
	r.stores, err = models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	r.routes = models.NewCrossSeedRouteStore(db)
	r.pool, err = qbittorrent.NewClientPool(r.stores, models.NewInstanceErrorStore(db), time.Minute)
	require.NoError(t, err)
	t.Cleanup(func() { _ = r.pool.Close() })
	r.sync = &scanSync{SyncManager: qbittorrent.NewSyncManager(r.pool, nil)}
	backends := fsops.NewPool(r.stores, local.NewBackend())
	r.scheduleFixture = &scheduleFixture{db: db, store: store, notifier: &recordingNotifier{}, notices: systemnotice.New(nil), activity: newActivityLog()}
	r.activity.combinedRuns = true
	r.parts = Parts{
		Instances: r.stores, CrossSeedStore: store, Settings: store, RunHistory: runhistory.New(db, nil), Sync: r.sync,
		Blocklist: models.NewCrossSeedBlocklistStore(db), BackendPool: backends, Settler: NewSettler(r.sync, nil),
		CrossSeedRoutes: crossseedroute.NewService(r.routes, r.stores, r.pool, r.sync.SyncManager, backends),
		Notifier:        r.notifier, SystemNotices: r.notices, Activity: r.activity,
		GazelleRoute: fakeGazelleRoute("http://ops.test", testutil.ServeInProcess(r.site)),
	}
	for _, name := range names {
		r.connect(name)
	}
	r.start(string(experimental.MultiInstanceLibraryScan))
	r.stopRunAtEnd(t)
	return r
}

func (r *clientsRig) start(features ...string) {
	r.t.Helper()
	r.parts.Experimental = experimental.New(features)
	r.svc = testService(r.t, r.parts)
	r.svc.placement.visibleRetryDelay = time.Nanosecond
}

func (r *clientsRig) connect(name string) {
	r.t.Helper()
	client := &scanClient{name: name, savePath: filepath.Join(r.dir, name)}
	require.NoError(r.t, os.MkdirAll(client.savePath, 0o755))
	client.Server = qbtstub.New(r.t, client.savePath)
	client.WebAPIVersion = "2.11.4"
	front := httptest.NewServer(http.HandlerFunc(client.serve))
	r.t.Cleanup(front.Close)
	instance, err := r.stores.Create(r.t.Context(), name, front.URL, "user", "pass", nil, nil, false, new(true))
	require.NoError(r.t, err)
	client.id = instance.ID
	r.clients[name] = client
	if r.instanceID == 0 {
		r.instanceID = client.id
	}
}

func (r *clientsRig) links() string { return filepath.Join(r.dir, "links") }

func (r *clientsRig) linkMode(name string, on bool) {
	r.t.Helper()
	instance, err := r.stores.Get(r.t.Context(), r.clients[name].id)
	require.NoError(r.t, err)
	_, err = r.stores.Update(r.t.Context(), instance.ID, instance.Name, instance.Host, instance.Username, "", nil, nil,
		&models.InstanceUpdateParams{UseHardlinks: new(on), HardlinkBaseDir: new(r.links())})
	require.NoError(r.t, err)
}

func (r *clientsRig) route(source, crossSeed string) {
	r.t.Helper()
	r.linkMode(source, true)
	base := fsops.CleanPath(fsops.HostPaths, r.links())
	require.NoError(r.t, r.routes.Upsert(r.t.Context(), &models.CrossSeedRoute{
		SourceInstanceID: r.clients[source].id, CrossSeedInstanceID: r.clients[crossSeed].id,
		Rows: []models.CrossSeedRouteRow{{BaseDir: base, MappedPath: filepath.ToSlash(r.links())}},
	}))
}

func (r *clientsRig) torrent(label, site string, size int) []byte {
	r.t.Helper()
	data, err := bencode.Marshal(map[string]any{
		"announce": otherTracker,
		"info": map[string]any{
			"name": label + " - " + label + " (2024) [FLAC]", "source": site, "piece length": int64(floorPiece), "pieces": string(make([]byte, metainfo.HashSize)),
			"files": []map[string]any{{"length": int64(size), "path": []string{label + ".flac"}}},
		},
	})
	require.NoError(r.t, err)
	return data
}

func (r *clientsRig) hold(name string, labels ...string) {
	r.t.Helper()
	client := r.clients[name]
	for _, label := range labels {
		found, offered := r.site.offers[label]
		if !offered {
			r.site.labels = append(r.site.labels, label)
			found.size = 1000 + len(r.site.labels)
			found.data = r.torrent(label, "OPS", found.size)
			meta, err := ParseTorrentMetadataWithInfo(found.data)
			require.NoError(r.t, err)
			found.hash = meta.HashV1.String()
			r.site.offers[label] = found
		}
		file := filepath.Join(client.savePath, label+" - "+label+" (2024) [FLAC]", label+".flac")
		require.NoError(r.t, os.MkdirAll(filepath.Dir(file), 0o755))
		require.NoError(r.t, os.WriteFile(file, bytes.Repeat([]byte{1}, found.size), 0o600))
		added := time.Now().Add(-time.Duration(len(r.site.labels)) * time.Minute).Unix()
		client.Edit(client.Seed(r.torrent(label, name, found.size), client.savePath), func(torrent *qbtstub.Torrent) {
			torrent.CompletionOn, torrent.AddedOn = added, added
		})
	}
}

func (r *clientsRig) turnOff(name string) {
	if _, err := r.stores.SetActiveState(r.t.Context(), r.clients[name].id, false); err != nil {
		r.t.Error(err)
	}
}

func (r *clientsRig) down(name string) { r.clients[name].offline.Store(true) }

func (r *clientsRig) failOnce(name string, then func()) { r.clients[name].failOnce.Store(&then) }

func (r *clientsRig) drop(name string) {
	r.down(name)
	if _, err := r.sync.GetTorrentRefsFresh(r.t.Context(), r.clients[name].id, qbittorrent.TorrentRefFilter{}); err == nil {
		r.t.Error("the dead client answered")
	}
}

func (r *clientsRig) up(name string) {
	r.clients[name].offline.Store(false)
	r.pool.ResetFailureTracking(r.clients[name].id)
}

func (r *clientsRig) selection(names ...string) []int {
	ids := make([]int, 0, len(names))
	for _, name := range names {
		ids = append(ids, r.clients[name].id)
	}
	return ids
}

func (r *clientsRig) crossSeeds(name string) []string {
	var held []string
	for _, label := range r.site.labels {
		if r.clients[name].Has(r.site.offers[label].hash) {
			held = append(held, label)
		}
	}
	return held
}

type scanEnd struct {
	run      *models.CrossSeedSearchRun
	sources  map[string]models.SearchRunSource
	searched []string
}

func (e *scanEnd) states() map[string]models.SearchSourceState {
	states := map[string]models.SearchSourceState{}
	for name := range e.sources {
		states[name] = e.sources[name].State
	}
	return states
}

func (e *scanEnd) message() string {
	if e.run.ErrorMessage == nil {
		return ""
	}
	return *e.run.ErrorMessage
}

func (r *clientsRig) scan(names ...string) *scanEnd {
	r.t.Helper()
	gate := make(chan struct{})
	reading := r.sync.reading
	r.sync.reading = func(instanceID int) error {
		<-gate
		if reading != nil {
			return reading(instanceID)
		}
		return nil
	}
	run, err := r.svc.startScheduledScan(r.t.Context(), r.settings, r.selection(names...))
	require.NoError(r.t, err)
	r.svc.searchMu.RLock()
	state := r.svc.searchState
	r.svc.searchMu.RUnlock()
	close(gate)
	r.waitRunEnd(r.t)
	r.sync.reading = reading
	list, err := r.svc.ListSearchRuns(r.t.Context(), 0, models.CrossSeedRunFilterAll, 1, 0)
	require.NoError(r.t, err)
	require.Equal(r.t, run.ID, list.Runs[0].ID)
	run = list.Runs[0].CrossSeedSearchRun
	require.Equal(r.t, state.sourceStatuses(), run.Sources, "Run history keeps what the run knew of each source")
	end := &scanEnd{run: run, sources: map[string]models.SearchRunSource{}, searched: r.site.searched}
	var totals models.SearchRunSource
	for _, source := range run.Sources {
		end.sources[source.InstanceName] = source
		totals.TotalTorrents += source.TotalTorrents
		totals.Processed += source.Processed
		totals.TorrentsWithCrossSeeds += source.TorrentsWithCrossSeeds
		totals.CrossSeedsAdded += source.CrossSeedsAdded
		totals.TorrentsFailed += source.TorrentsFailed
		totals.TorrentsSkipped += source.TorrentsSkipped
		totals.WaitingTorrents += source.WaitingTorrents
	}
	require.Equal(r.t, models.SearchRunSource{
		TotalTorrents: run.TotalTorrents, Processed: run.Processed, TorrentsWithCrossSeeds: run.TorrentsWithCrossSeeds, CrossSeedsAdded: run.CrossSeedsAdded,
		TorrentsFailed: run.TorrentsFailed, TorrentsSkipped: run.TorrentsSkipped, WaitingTorrents: run.WaitingTorrents,
	}, totals, "the totals of the run are the sums over its sources")
	r.site.searched = nil
	return end
}

func (r *clientsRig) tagAll(name, tag string) {
	r.t.Helper()
	refs, err := r.sync.GetTorrentRefsFresh(r.t.Context(), r.clients[name].id, qbittorrent.TorrentRefFilter{})
	require.NoError(r.t, err)
	for _, torrent := range refs {
		r.clients[name].Edit(torrent.Hash, func(held *qbtstub.Torrent) { held.Tags = []string{tag} })
	}
}
