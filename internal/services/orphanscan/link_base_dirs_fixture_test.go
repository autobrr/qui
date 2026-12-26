// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/notifications"
	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/pkg/hardlink"
)

type linkInstanceGetter struct{ instance *models.Instance }

func (g linkInstanceGetter) Get(context.Context, int) (*models.Instance, error) {
	return g.instance, nil
}

type noIdentityBelowBackend struct {
	fsops.Backend
	dir  string
	fail bool
}

func (b noIdentityBelowBackend) WalkDir(ctx context.Context, root string, opts fsops.WalkOptions) (<-chan fsops.WalkEntry, error) {
	in, err := b.Backend.WalkDir(ctx, root, opts)
	if err != nil {
		return nil, err
	}
	out := make(chan fsops.WalkEntry)
	go func() {
		defer close(out)
		for e := range in {
			if !b.fail && !e.IsDir && strings.HasPrefix(e.Path, b.dir+string(filepath.Separator)) {
				e.FileID = hardlink.FileID{}
			}
			select {
			case out <- e:
			case <-ctx.Done():
				for range in {
				}
				return
			}
		}
		if b.fail && root == b.dir {
			out <- fsops.WalkEntry{Path: filepath.Join(root, "lost"), Err: errLinkLost}
		}
	}()
	return out, nil
}

var (
	errLinkLost  = errors.New("connection to the server was lost")
	errPeerFiles = errors.New("the file lists of the other instance are unavailable")
)

type linkOptions struct {
	baseDirs            func(root string) string
	reflinks            bool
	linkModeOff         bool
	scheduled           bool
	autoCleanupMaxFiles int
	maxFilesPerRun      int
	gracePeriodMinutes  int
	abandonedDirs       bool
	ignorePaths         func(root string) []string
	peerSavePath        func(root string) string
	aliases             func(root string) []string
	noIdentityBelow     func(root string) string
	failBelow           func(root string) string
	missingSavePath     bool
	events              chan notifications.Event
	magnetIn            func(root string) string
	checkingIn          func(root string) string
	noTorrents          bool
	noDefaultSavePath   bool
	failSQL             string
	peerFails           bool
	peerTorrentsFail    bool
	peerTorrentsFailOne bool
	peerLastRunPaths    func(root string) []string
	peerChecking        bool
	peerMagnet          bool
	postBuild           func(f *linkFixture)
	beforeScan          func(f *linkFixture)
}

type linkFixture struct {
	svc       *Service
	peerFails bool
	extra     []qbt.Torrent
	progress  ScanProgress
	instance  *models.Instance
	store     *models.OrphanScanStore
	runID     int64
	root      string
	downloads string
	links     string
}

func newLinkFixture(t *testing.T, opts linkOptions, build func(f *linkFixture)) *linkFixture {
	t.Helper()

	root := t.TempDir()
	f := &linkFixture{root: root, downloads: filepath.Join(root, "downloads"), links: filepath.Join(root, "links")}
	torrentSavePath := filepath.Join(f.downloads, "mydata")
	writeFile(t, filepath.Join(torrentSavePath, "owned.mkv"))
	build(f)

	baseDirs := f.links
	if opts.baseDirs != nil {
		baseDirs = opts.baseDirs(root)
	}
	instance := &models.Instance{
		ID: 1, Name: "test", IsActive: true, HasLocalFilesystemAccess: true,
		UseHardlinks: !opts.reflinks && !opts.linkModeOff, UseReflinks: opts.reflinks && !opts.linkModeOff,
		HardlinkBaseDir: baseDirs,
	}
	f.instance = instance
	instances := []*models.Instance{instance}
	if opts.peerSavePath != nil {
		instances = append(instances, &models.Instance{ID: 2, Name: "peer", IsActive: true, HasLocalFilesystemAccess: true})
	}

	db := testdb.NewMigratedSQLite(t, "orphanscan-link-base-dirs")
	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	_, err = instanceStore.Create(t.Context(), "test", "http://127.0.0.1:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	f.store = models.NewOrphanScanStore(db)
	var backend fsops.Backend = local.NewBackend()
	if opts.aliases != nil {
		backend = &aliasWalkBackend{Backend: backend, ids: sameFile(opts.aliases(root)...)}
	}
	if opts.noIdentityBelow != nil {
		backend = noIdentityBelowBackend{Backend: backend, dir: opts.noIdentityBelow(root)}
	}
	if opts.failBelow != nil {
		backend = noIdentityBelowBackend{Backend: backend, dir: opts.failBelow(root), fail: true}
	}
	var notifier notifications.Notifier
	if opts.events != nil {
		notifier = scanNotifier{events: opts.events}
	}
	f.svc = NewService(DefaultConfig(), nil, f.store, nil, notifier, fsops.NewPool(linkInstanceGetter{instance}, backend))
	stubSync(f.svc).getClient = func(context.Context, int) (healthChecker, error) {
		return stubHealthChecker{healthy: true, lastSync: time.Now().Add(-time.Minute)}, nil
	}
	stubSync(f.svc).listInstances = func(context.Context) ([]*models.Instance, error) { return instances, nil }
	peerFailures := 0
	if opts.peerTorrentsFailOne {
		peerFailures = 1
	}
	stubSync(f.svc).getAllTorrents = func(_ context.Context, instanceID int) ([]qbt.Torrent, error) {
		if instanceID == 2 && (opts.peerTorrentsFail || peerFailures > 0) {
			peerFailures--
			return nil, errPeerFiles
		}
		if instanceID == 2 && opts.peerChecking {
			return []qbt.Torrent{{Hash: hPeer, SavePath: opts.peerSavePath(root), State: qbt.TorrentStateCheckingUp}}, nil
		}
		if instanceID == 2 && opts.peerMagnet {
			return []qbt.Torrent{magnetOf(hPeer, opts.peerSavePath(root))}, nil
		}
		if instanceID == 2 {
			return []qbt.Torrent{{Hash: hPeer, SavePath: opts.peerSavePath(root), State: qbt.TorrentStatePausedUp}}, nil
		}
		torrents := slices.Clone(f.extra)
		if !opts.noTorrents {
			torrents = append(torrents, qbt.Torrent{Hash: hOwned, SavePath: torrentSavePath, State: qbt.TorrentStatePausedUp})
		}
		if opts.missingSavePath {
			torrents = append(torrents, qbt.Torrent{Hash: hPending, SavePath: filepath.Join(root, "gone"), State: qbt.TorrentStatePausedUp})
		}
		return torrents, nil
	}
	stubSync(f.svc).getTorrentFilesBatch = func(_ context.Context, instanceID int, _ []string) (map[string]qbt.TorrentFiles, error) {
		if instanceID == 2 && f.peerFails {
			return nil, errPeerFiles
		}
		if instanceID == 2 && (opts.peerChecking || opts.peerMagnet) {
			return map[string]qbt.TorrentFiles{}, nil
		}
		if instanceID == 2 {
			return map[string]qbt.TorrentFiles{hPeer: {{Name: "peer.mkv", Size: 1}}}, nil
		}
		return map[string]qbt.TorrentFiles{hOwned: {{Name: "owned.mkv", Size: 1}}, hPending: {{Name: "gone.mkv", Size: 1}}, hPlain: {{Name: "kept.mkv", Size: 1}}}, nil
	}
	stubSync(f.svc).folders(qbittorrent.InstanceFolders{DefaultSavePath: f.downloads})

	maxFiles := opts.maxFilesPerRun
	if maxFiles == 0 {
		maxFiles = 1000
	}
	var ignorePaths []string
	if opts.ignorePaths != nil {
		ignorePaths = opts.ignorePaths(root)
	}
	_, err = f.store.UpsertSettings(t.Context(), &models.OrphanScanSettings{
		InstanceID:          1,
		GracePeriodMinutes:  opts.gracePeriodMinutes,
		IgnorePaths:         ignorePaths,
		ScanIntervalHours:   24,
		PreviewSort:         "size_desc",
		MaxFilesPerRun:      maxFiles,
		AutoCleanupEnabled:  opts.autoCleanupMaxFiles > 0,
		AutoCleanupMaxFiles: opts.autoCleanupMaxFiles,
		ScanDefaultSavePath: !opts.noDefaultSavePath,
		DeleteAbandonedDirs: opts.abandonedDirs,
	})
	require.NoError(t, err)
	f.peerFails = opts.peerFails
	if opts.peerLastRunPaths != nil {
		f.svc.lastRuns = peerLastRun{paths: opts.peerLastRunPaths(root)}
	}
	if opts.magnetIn != nil {
		f.extra = []qbt.Torrent{magnet(opts.magnetIn(root))}
	}
	if opts.checkingIn != nil {
		f.extra = []qbt.Torrent{{Hash: hChecking, SavePath: opts.checkingIn(root), State: qbt.TorrentStateCheckingUp}}
	}
	if opts.postBuild != nil {
		opts.postBuild(f)
	}
	if opts.beforeScan != nil {
		opts.beforeScan(f)
	}
	if opts.failSQL != "" {
		_, err = db.ExecContext(t.Context(), opts.failSQL)
		require.NoError(t, err)
	}

	f.runID = f.scan(t, opts.scheduled)
	return f
}

func (f *linkFixture) scan(t *testing.T, scheduled bool) int64 {
	t.Helper()
	trigger := "manual"
	if scheduled {
		trigger = "scheduled"
	}
	runID, err := f.store.CreateRunIfNoActive(t.Context(), 1, trigger)
	require.NoError(t, err)
	f.svc.beforePreviewReady = func() { f.progress, _ = f.svc.ScanProgress(runID) }
	f.svc.executeScan(context.Background(), 1, runID)
	f.svc.WaitForRuns()
	return runID
}

func (f *linkFixture) run(t *testing.T) *models.OrphanScanRun {
	t.Helper()
	run, err := f.store.GetRun(t.Context(), f.runID)
	require.NoError(t, err)
	return run
}

type linkRow struct {
	path   string
	only   bool
	status models.OrphanScanFileStatus
}

func (f *linkFixture) rows(t *testing.T) []linkRow {
	t.Helper()
	files, err := f.store.ListFiles(t.Context(), f.runID, 1000, 0, "size_desc")
	require.NoError(t, err)
	rows := make([]linkRow, len(files))
	for i, file := range files {
		rel, err := filepath.Rel(f.root, file.FilePath)
		require.NoError(t, err)
		rows[i] = linkRow{path: filepath.ToSlash(rel), only: file.LinkBaseDirOnly, status: file.Status}
	}
	slices.SortFunc(rows, func(a, b linkRow) int { return strings.Compare(a.path, b.path) })
	return rows
}

func writeSized(t *testing.T, path string, size int) {
	t.Helper()
	require.NoError(t, os.MkdirAll(filepath.Dir(path), 0o750))
	require.NoError(t, os.WriteFile(path, make([]byte, size), 0o600))
}

func magnet(savePath string) qbt.Torrent {
	return magnetOf(hMagnet, savePath)
}

func magnetOf(hash, savePath string) qbt.Torrent {
	return qbt.Torrent{Hash: hash, SavePath: savePath, HasMetadata: new(false), State: qbt.TorrentStateMetaDl}
}

type peerLastRun struct{ paths []string }

func (p peerLastRun) GetLastCompletedRun(_ context.Context, instanceID int) (*models.OrphanScanRun, error) {
	if instanceID != 2 {
		return nil, nil
	}
	return &models.OrphanScanRun{InstanceID: 2, ScanPaths: p.paths}, nil
}
