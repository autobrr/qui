// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/qbittorrent/syncowner"
	"github.com/autobrr/qui/internal/services/activity"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
	"github.com/autobrr/qui/internal/services/externalprograms"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/internal/services/notifications"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/services/systemnotice"
	"github.com/autobrr/qui/internal/testutil"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/pkg/infohash"
)

func testService(tb testing.TB, p Parts) *Service {
	tb.Helper()
	if p.Instances == nil {
		p.Instances = noInstances{}
	}
	if p.Sync == nil {
		p.Sync = emptySync{}
	}
	if p.Settings == nil {
		p.Settings = fixedSettings{settings: models.DefaultCrossSeedAutomationSettings()}
	}
	if p.Torznab == nil {
		p.Torznab = jackett.NewService(noIndexers{})
		tb.Cleanup(p.Torznab.Close)
	}
	if p.ProgramRunner == nil {
		p.ProgramRunner = runsNothing{}
	}
	if p.Notifier == nil {
		p.Notifier = dropsNotices{}
	}
	if p.SystemNotices == nil {
		p.SystemNotices = systemnotice.New(p.Notifier)
	}
	if p.HelperTorrents == nil {
		p.HelperTorrents = noHelperTorrents{}
	}
	if p.Activity == nil {
		p.Activity = activity.NopPublisher{}
	}
	if p.MetadataCredsRevision == nil {
		p.MetadataCredsRevision = func(context.Context) (time.Time, error) { return time.Time{}, nil }
	}
	if p.MetadataCredentials == nil {
		p.MetadataCredentials = func(context.Context) (string, string, error) { return "", "", nil }
	}
	if p.MetadataTransport == nil {
		p.MetadataTransport = testutil.NoNetwork{}
	}
	if p.RunHistory == nil && p.CrossSeedStore != nil {
		p.RunHistory = runhistory.New(testdb.NewMigratedSQLite(tb, "run-history"), nil)
	}
	if p.GazelleRoute == nil {
		p.GazelleRoute = fakeGazelleRoute("http://gazelle.example.invalid", testutil.NoNetwork{})
	}
	svc := NewService(p)
	svc.metadataService = nil
	svc.gazelleSlots = gazellemusic.NewUnpacedRequestSlots()
	shortenAlignerWaits(svc.aligner)
	tb.Cleanup(serviceCachesCloser(svc))
	return svc
}

func fakeGazelleRoute(baseURL string, transport http.RoundTripper) func(gazellemusic.Site) gazellemusic.Route {
	return func(gazellemusic.Site) gazellemusic.Route {
		return gazellemusic.Route{BaseURL: baseURL, Transport: transport}
	}
}

func fakeGazelleClient(host, baseURL, key string) *gazellemusic.Client {
	site, _ := gazellemusic.SiteByHost(host)
	return gazellemusic.NewClient(site, key, gazellemusic.NewUnpacedRequestSlots(), fakeGazelleRoute(baseURL, http.DefaultTransport)(site))
}

func serviceCachesCloser(s *Service) func() {
	closers := []func(){
		s.searchResultCache.Close,
		s.asyncFilteringCache.Close,
		s.gazelleLocalCache.Close,
		s.indexerDomainCache.Close,
		s.torrentFilesCache.Close,
		s.dedupCache.Close,
		s.releaseCache.Close,
		s.stringNormalizer.Close,
	}
	return func() {
		for _, closeCache := range closers {
			closeCache()
		}
	}
}

func shortenAlignerWaits(a *Aligner) {
	a.filesWait = 50 * time.Millisecond
	a.verifyWait = 20 * time.Millisecond
	a.pollEvery = time.Millisecond
	a.retryDelay = time.Millisecond
	a.timeout = 5 * time.Second
}

type emptySync struct{}

var _ serviceSync = emptySync{}

func (emptySync) GetTorrentRefs(context.Context, int, qbittorrent.TorrentRefFilter) ([]*qbt.Torrent, error) {
	return nil, nil
}

func (emptySync) GetTorrentFilesBatch(context.Context, int, []string, qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error) {
	return map[string]qbt.TorrentFiles{}, nil
}

func (emptySync) ExportTorrent(context.Context, int, string) ([]byte, string, string, error) {
	return nil, "", "", nil
}

func (emptySync) HasTorrentByAnyHash(context.Context, int, []infohash.Hash) (*qbt.Torrent, bool, error) {
	return nil, false, nil
}

func (emptySync) GetTorrentProperties(context.Context, int, string) (*qbt.TorrentProperties, error) {
	return &qbt.TorrentProperties{}, nil
}

func (emptySync) GetAppPreferences(context.Context, int) (qbt.AppPreferences, error) {
	return qbt.AppPreferences{}, nil
}

func (emptySync) AddTorrent(context.Context, int, []byte, map[string]string) (*qbt.TorrentAddResponse, error) {
	return &qbt.TorrentAddResponse{}, nil
}

func (emptySync) BulkAction(context.Context, int, []string, string) error        { return nil }
func (emptySync) AwaitAdded(ctx context.Context, _ int, _ []infohash.Hash) error { return ctx.Err() }
func (emptySync) RecheckAdded(context.Context, int, []infohash.Hash) error       { return nil }

func (emptySync) GetCachedInstanceTorrents(context.Context, int) ([]qbittorrent.CrossInstanceTorrentView, error) {
	return nil, nil
}

func (emptySync) ExtractDomainFromURL(string) string { return "" }

func (emptySync) GetSyncOwner(context.Context, int) (*syncowner.Owner, error) { return nil, nil }

func (emptySync) RenameTorrent(context.Context, int, string, string, qbittorrent.Actor) error {
	return nil
}

func (emptySync) RenameTorrentFile(context.Context, int, string, string, string, qbittorrent.Actor) error {
	return nil
}

func (emptySync) RenameTorrentFolder(context.Context, int, string, string, string, qbittorrent.Actor) error {
	return nil
}

func (emptySync) GetCategories(context.Context, int) (map[string]qbt.Category, error) {
	return map[string]qbt.Category{}, nil
}

func (emptySync) CreateCategory(context.Context, int, string, string) error { return nil }

func (emptySync) AwaitDirectoryContent(context.Context, int, string, qbt.DirectoryContentMode) (any, error) {
	return []string{}, nil
}

func (emptySync) ReadInstanceTorrents(context.Context, int) ([]qbittorrent.CrossInstanceTorrentView, error) {
	return nil, nil
}

func (emptySync) LastSuccessfulSync(context.Context, int) time.Time { return time.Time{} }

func (emptySync) SetCopyGroups(*qbittorrent.CopyGroups) {}

func (emptySync) TorrentLabel(context.Context, int, infohash.Hash) qbittorrent.TorrentLabel {
	return qbittorrent.TorrentLabel{}
}

func (emptySync) SetFilesChangedHandler(func(instanceID int, hash string)) {}

func stubTorrent(hash, name string, files qbt.TorrentFiles) qbtstub.Torrent {
	torrent := qbtstub.Torrent{Hash: hash, Name: name, Layout: qbtstub.NoRootFolder}
	for _, file := range files {
		torrent.Files = append(torrent.Files, file.Name)
		torrent.Sizes = append(torrent.Sizes, file.Size)
	}
	return torrent
}

type fixedSettings struct {
	settings *models.CrossSeedAutomationSettings
	err      error
}

func (f fixedSettings) GetSettings(context.Context) (*models.CrossSeedAutomationSettings, error) {
	return f.settings, f.err
}

type countedSettings struct {
	fixedSettings
	reads atomic.Int32
}

func (c *countedSettings) GetSettings(ctx context.Context) (*models.CrossSeedAutomationSettings, error) {
	c.reads.Add(1)
	return c.fixedSettings.GetSettings(ctx)
}

type noInstances struct{}

func (noInstances) Get(context.Context, int) (*models.Instance, error) {
	return nil, models.ErrInstanceNotFound
}

func (noInstances) List(context.Context) ([]*models.Instance, error) { return nil, nil }

type noIndexers struct{}

func (noIndexers) Get(context.Context, int) (*models.TorznabIndexer, error) {
	return nil, models.ErrTorznabIndexerNotFound
}

func (noIndexers) List(context.Context) ([]*models.TorznabIndexer, error) { return nil, nil }

func (noIndexers) ListEnabled(context.Context) ([]*models.TorznabIndexer, error) { return nil, nil }

func (noIndexers) GetDecryptedAPIKey(*models.TorznabIndexer) (string, error) { return "", nil }

func (noIndexers) GetDecryptedBasicPassword(*models.TorznabIndexer) (string, error) { return "", nil }

func (noIndexers) GetCapabilities(context.Context, int) ([]string, error) { return nil, nil }

func (noIndexers) SetCapabilities(context.Context, int, []string) error { return nil }

func (noIndexers) SetCategories(context.Context, int, []models.TorznabIndexerCategory) error {
	return nil
}

func (noIndexers) SetLimits(context.Context, int, int, int) error { return nil }

func (noIndexers) RecordLatency(context.Context, int, string, int, bool) error { return nil }

func (noIndexers) CleanupOldLatency(context.Context, time.Duration) (int64, error) { return 0, nil }

func (noIndexers) RecordError(context.Context, int, string, string) error { return nil }

type dropsNotices struct{}

func (dropsNotices) Notify(context.Context, notifications.Event) {}

type runsNothing struct{}

func (runsNothing) Execute(context.Context, externalprograms.ExecuteRequest) externalprograms.ExecuteResult {
	return externalprograms.ExecuteResult{}
}

type noHelperTorrents struct{}

func (noHelperTorrents) IsHelper(int, string) bool { return false }
