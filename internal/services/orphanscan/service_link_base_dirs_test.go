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
			if !e.IsDir && strings.HasPrefix(e.Path, b.dir+string(filepath.Separator)) {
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
			out <- fsops.WalkEntry{LstatInfo: fsops.LstatInfo{Path: filepath.Join(root, "lost")}, Err: errLinkLost}
		}
	}()
	return out, nil
}

var errLinkLost = errors.New("connection to the server was lost")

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
}

type linkFixture struct {
	svc       *Service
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
	stubSync(f.svc).getAllTorrents = func(_ context.Context, instanceID int) ([]qbt.Torrent, error) {
		if instanceID == 2 {
			return []qbt.Torrent{{Hash: hPeer, SavePath: opts.peerSavePath(root), State: qbt.TorrentStatePausedUp}}, nil
		}
		torrents := []qbt.Torrent{{Hash: hOwned, SavePath: torrentSavePath, State: qbt.TorrentStatePausedUp}}
		if opts.missingSavePath {
			torrents = append(torrents, qbt.Torrent{Hash: hPending, SavePath: filepath.Join(root, "gone"), State: qbt.TorrentStatePausedUp})
		}
		return torrents, nil
	}
	stubSync(f.svc).getTorrentFilesBatch = func(_ context.Context, instanceID int, _ []string) (map[string]qbt.TorrentFiles, error) {
		if instanceID == 2 {
			return map[string]qbt.TorrentFiles{hPeer: {{Name: "peer.mkv", Size: 1}}}, nil
		}
		return map[string]qbt.TorrentFiles{hOwned: {{Name: "owned.mkv", Size: 1}}, hPending: {{Name: "gone.mkv", Size: 1}}}, nil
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
		ScanDefaultSavePath: true,
		DeleteAbandonedDirs: opts.abandonedDirs,
	})
	require.NoError(t, err)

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

func TestLinkBaseDirs_AutoCleanupDeletesTheScanPathOrphansAndKeepsTheRest(t *testing.T) {
	var normal, linked []string
	f := newLinkFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 100}, func(f *linkFixture) {
		for _, name := range []string{"a.mkv", "b.mkv", "c.mkv"} {
			normal = append(normal, filepath.Join(f.downloads, "old", name))
		}
		for _, name := range []string{"Show.S01E01.mkv", "Show.S01E02.mkv", "Show.S01E03.mkv", "Show.S01E04.mkv", "Show.S01E05.mkv"} {
			linked = append(linked, filepath.Join(f.links, "TrackerA", name, name))
		}
		for _, p := range slices.Concat(normal, linked) {
			writeFile(t, p)
		}
	})

	run := f.run(t)
	require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
	require.Equal(t, 3, run.FilesDeleted)
	require.Equal(t, 5, run.FilesKept)
	require.Equal(t, 5, run.LinkBaseDirFiles)
	require.False(t, run.Partial)
	for _, p := range normal {
		require.NoFileExists(t, p)
	}
	for _, p := range linked {
		require.FileExists(t, p)
	}
	for _, row := range f.rows(t) {
		require.Equal(t, row.only, row.status == models.OrphanScanFileStatusKept, row.path)
	}

	next, err := f.store.CreateRunIfNoActive(t.Context(), 1, "scheduled")
	require.NoError(t, err)
	require.NotZero(t, next)
}

func TestLinkBaseDirs_ScheduledRunWithOnlyLinkBaseDirOrphansCompletes(t *testing.T) {
	for _, tc := range []struct {
		name    string
		partial bool
	}{
		{"a complete scan", false},
		{"a partial scan", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var own, leftover string
			events := make(chan notifications.Event, 10)
			f := newLinkFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 100, missingSavePath: tc.partial, events: events}, func(f *linkFixture) {
				own = filepath.Join(f.links, "my-notes.txt")
				leftover = filepath.Join(f.links, "TrackerA", "Show.S01E01.mkv", "Show.S01E01.mkv")
				writeFile(t, own)
				writeFile(t, leftover)
			})

			run := f.run(t)
			require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
			require.Equal(t, tc.partial, run.Partial)
			require.Equal(t, 2, run.FilesKept)
			require.Zero(t, run.FilesDeleted)
			require.FileExists(t, own)
			require.FileExists(t, leftover)
			require.Equal(t, []linkRow{
				{path: "links/TrackerA/Show.S01E01.mkv/Show.S01E01.mkv", only: true, status: models.OrphanScanFileStatusKept},
				{path: "links/my-notes.txt", only: true, status: models.OrphanScanFileStatusKept},
			}, f.rows(t))

			close(events)
			sent := 0
			for event := range events {
				require.Equal(t, notifications.EventOrphanScanCompleted, event.Type)
				sent++
			}
			require.Equal(t, 1, sent)

			_, err := f.store.CreateRunIfNoActive(t.Context(), 1, "scheduled")
			require.NoError(t, err)
		})
	}
}

func TestLinkBaseDirs_ManualConfirmDeletesTheMarkedRows(t *testing.T) {
	var normal, linked string
	f := newLinkFixture(t, linkOptions{}, func(f *linkFixture) {
		normal = filepath.Join(f.downloads, "old.mkv")
		linked = filepath.Join(f.links, "TrackerA", "Show.S01E01.mkv")
		writeFile(t, normal)
		writeFile(t, linked)
	})

	require.Equal(t, []linkRow{
		{path: "downloads/old.mkv", status: models.OrphanScanFileStatusPending},
		{path: "links/TrackerA/Show.S01E01.mkv", only: true, status: models.OrphanScanFileStatusPending},
	}, f.rows(t))
	require.Equal(t, []string{f.links}, f.run(t).LinkBaseDirs)

	require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
	f.svc.WaitForRuns()

	run := f.run(t)
	require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
	require.Equal(t, 2, run.FilesDeleted)
	require.Zero(t, run.FilesKept)
	require.NoFileExists(t, normal)
	require.NoFileExists(t, linked)
}

func TestLinkBaseDirs_InsideTheDefaultSavePathKeepsTheScanPathBehaviour(t *testing.T) {
	var orphan string
	opts := linkOptions{
		scheduled: true, autoCleanupMaxFiles: 100, abandonedDirs: true,
		baseDirs: func(root string) string { return filepath.Join(root, "downloads", "links") },
	}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		orphan = filepath.Join(f.downloads, "links", "TrackerA", "x.mkv")
		writeFile(t, orphan)
	})

	run := f.run(t)
	require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
	require.Equal(t, []linkRow{
		{path: "downloads/links/TrackerA", status: models.OrphanScanFileStatusDeleted},
		{path: "downloads/links/TrackerA/x.mkv", status: models.OrphanScanFileStatusDeleted},
	}, f.rows(t))
	require.Empty(t, run.LinkBaseDirs)
	require.Zero(t, run.FilesKept)
	require.NoFileExists(t, orphan)
	require.DirExists(t, filepath.Join(f.downloads, "links"))
}

func TestLinkBaseDirs_EveryConfiguredDirectoryInEveryLinkMode(t *testing.T) {
	for _, tc := range []struct {
		name string
		opts linkOptions
	}{
		{"hardlink", linkOptions{}},
		{"reflink", linkOptions{reflinks: true}},
		{"link mode off", linkOptions{linkModeOff: true}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tc.opts.baseDirs = func(root string) string {
				return filepath.Join(root, "links") + " , ," + filepath.Join(root, "more") + ",relative/dir"
			}
			f := newLinkFixture(t, tc.opts, func(f *linkFixture) {
				writeFile(t, filepath.Join(f.links, "a.mkv"))
				writeFile(t, filepath.Join(f.root, "more", "b.mkv"))
			})

			require.Equal(t, []linkRow{
				{path: "links/a.mkv", only: true, status: models.OrphanScanFileStatusPending},
				{path: "more/b.mkv", only: true, status: models.OrphanScanFileStatusPending},
			}, f.rows(t))
		})
	}
}

func TestLinkBaseDirs_ListsAnOrphanThatTwoDirectoriesReachOnce(t *testing.T) {
	opts := linkOptions{baseDirs: func(root string) string {
		return filepath.Join(root, "links") + "," + filepath.Join(root, "links", "TrackerA") + "," + filepath.Join(root, "links") + string(filepath.Separator)
	}}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.links, "TrackerA", "x.mkv"))
	})

	require.Equal(t, []linkRow{
		{path: "links/TrackerA/x.mkv", only: true, status: models.OrphanScanFileStatusPending},
	}, f.rows(t))
}

func TestLinkBaseDirs_AFileWithTwoPathsKeepsTheScanPathRow(t *testing.T) {
	opts := linkOptions{
		baseDirs: func(root string) string { return filepath.Join(root, "alinks") },
		aliases: func(root string) []string {
			return []string{filepath.Join(root, "alinks", "a.mkv"), filepath.Join(root, "downloads", "z.mkv")}
		},
	}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.root, "alinks", "a.mkv"))
		writeFile(t, filepath.Join(f.downloads, "z.mkv"))
	})

	require.Equal(t, []linkRow{
		{path: "downloads/z.mkv", status: models.OrphanScanFileStatusPending},
	}, f.rows(t))
}

func TestLinkBaseDirs_ProtectionsApplyBelowTheLinkBaseDirectory(t *testing.T) {
	opts := linkOptions{
		gracePeriodMinutes: 60,
		ignorePaths:        func(root string) []string { return []string{filepath.Join(root, "links", "keep")} },
		peerSavePath:       func(root string) string { return filepath.Join(root, "links", "TrackerB", "Peer") },
	}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		for _, p := range []string{
			filepath.Join(f.links, "old.mkv"),
			filepath.Join(f.links, "keep", "mine.mkv"),
			filepath.Join(f.links, "TrackerB", "Peer", "peer.mkv"),
		} {
			writeFile(t, p)
			backdate(t, p)
		}
		writeFile(t, filepath.Join(f.links, "fresh.mkv"))
	})

	require.Equal(t, []linkRow{
		{path: "links/old.mkv", only: true, status: models.OrphanScanFileStatusPending},
	}, f.rows(t))
}

func TestLinkBaseDirs_MaxItemsDropsLinkBaseDirRowsFirst(t *testing.T) {
	f := newLinkFixture(t, linkOptions{maxFilesPerRun: 3}, func(f *linkFixture) {
		writeSized(t, filepath.Join(f.downloads, "a.mkv"), 1)
		writeSized(t, filepath.Join(f.downloads, "b.mkv"), 2)
		writeSized(t, filepath.Join(f.links, "big1.mkv"), 100)
		writeSized(t, filepath.Join(f.links, "big2.mkv"), 200)
	})

	run := f.run(t)
	require.True(t, run.Truncated)
	require.Equal(t, 1, run.LinkBaseDirFiles)
	require.Equal(t, []linkRow{
		{path: "downloads/a.mkv", status: models.OrphanScanFileStatusPending},
		{path: "downloads/b.mkv", status: models.OrphanScanFileStatusPending},
		{path: "links/big2.mkv", only: true, status: models.OrphanScanFileStatusPending},
	}, f.rows(t))
}

func TestLinkBaseDirs_DoNotCountTowardTheAutoCleanupThreshold(t *testing.T) {
	f := newLinkFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 2}, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.downloads, "a.mkv"))
		writeFile(t, filepath.Join(f.downloads, "b.mkv"))
		for _, name := range []string{"1.mkv", "2.mkv", "3.mkv"} {
			writeFile(t, filepath.Join(f.links, name))
		}
	})

	run := f.run(t)
	require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
	require.Equal(t, 2, run.FilesDeleted)
	require.Equal(t, 3, run.FilesKept)
}

func TestLinkBaseDirs_AMissingDirectoryIsNotAPartialScan(t *testing.T) {
	opts := linkOptions{
		scheduled: true, autoCleanupMaxFiles: 100,
		baseDirs: func(root string) string { return filepath.Join(root, "missing") + "," + filepath.Join(root, "links") },
	}
	var normal string
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		normal = filepath.Join(f.downloads, "old.mkv")
		writeFile(t, normal)
		writeFile(t, filepath.Join(f.links, "x.mkv"))
	})

	run := f.run(t)
	require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
	require.False(t, run.Partial)
	require.Empty(t, run.ErrorMessage)
	require.Equal(t, 1, run.FilesDeleted)
	require.Equal(t, 1, run.FilesKept)
	require.NoFileExists(t, normal)
}

func TestLinkBaseDirs_AutoCleanupKeepsACaseVariantSiblingOfAScanPath(t *testing.T) {
	var sibling, normal string
	opts := linkOptions{scheduled: true, autoCleanupMaxFiles: 100, baseDirs: func(root string) string { return root }}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		sibling = filepath.Join(f.root, "Downloads", "x.mkv")
		normal = filepath.Join(f.downloads, "old.mkv")
		writeFile(t, sibling)
		writeFile(t, normal)
	})
	if _, err := os.Stat(filepath.Join(f.root, "DOWNLOADS", "x.mkv")); err == nil {
		t.Skip("this filesystem folds the case of names, so the sibling is the scan path itself")
	}

	run := f.run(t)
	require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
	require.Equal(t, 1, run.FilesDeleted)
	require.Equal(t, 1, run.FilesKept)
	require.NoFileExists(t, normal)
	require.FileExists(t, sibling)
}

func TestLinkBaseDirs_AMissingFileIdentityKeepsTheScanPathCleanup(t *testing.T) {
	var normal, linked string
	opts := linkOptions{
		scheduled: true, autoCleanupMaxFiles: 100,
		noIdentityBelow: func(root string) string { return filepath.Join(root, "links") },
	}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		normal = filepath.Join(f.downloads, "old.mkv")
		linked = filepath.Join(f.links, "a.mkv")
		writeFile(t, normal)
		writeFile(t, linked)
	})

	run := f.run(t)
	require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
	require.False(t, run.Partial)
	require.True(t, run.IdentityComplete)
	require.Contains(t, run.ErrorMessage, f.links)
	require.Equal(t, 1, run.FilesDeleted)
	require.NoFileExists(t, normal)
	require.FileExists(t, linked)
	require.Equal(t, []linkRow{{path: "downloads/old.mkv", status: models.OrphanScanFileStatusDeleted}}, f.rows(t))
}

func TestLinkBaseDirs_ListedWithoutFileIdentityAndNeverAutoDeleted(t *testing.T) {
	for _, tc := range []struct {
		name       string
		scanOrphan bool
		status     models.OrphanScanRunStatus
	}{
		{"beside an orphan of a scan path", true, models.OrphanScanRunStatusPreviewReady},
		{"alone", false, models.OrphanScanRunStatusCompleted},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newModeFixture(t, "orphanscan-link-base-dirs-sftp", models.FilesystemModeRemote, nil)
			links := t.TempDir()
			linked := filepath.Join(links, "TrackerA", "x.mkv")
			writeFile(t, linked)
			if !tc.scanOrphan {
				require.NoError(t, os.Remove(f.orphan))
			}
			f.instance.mu.Lock()
			f.instance.inst.HardlinkBaseDir = links
			f.instance.mu.Unlock()

			run := f.scan(t, "scheduled")
			f.svc.WaitForRuns()
			run = f.run(t, run.ID)

			require.Equal(t, tc.status, run.Status, run.ErrorMessage)
			require.False(t, run.IdentityComplete)
			files, err := f.store.ListFiles(t.Context(), run.ID, 10, 0, "size_desc")
			require.NoError(t, err)
			only := map[string]bool{}
			for _, file := range files {
				only[file.FilePath] = file.LinkBaseDirOnly
			}
			want := map[string]bool{linked: true}
			if tc.scanOrphan {
				want[f.orphan] = false
			}
			require.Equal(t, want, only)
			require.Zero(t, f.removes.Load())
			require.FileExists(t, linked)
			if tc.scanOrphan {
				require.ErrorIs(t, f.svc.ConfirmDeletion(t.Context(), 1, run.ID), fsops.ErrNotCapable)
			}
		})
	}
}

func TestLinkBaseDirs_AWalkThatFailsAfterAGapKeepsTheScanPathCleanup(t *testing.T) {
	var normal string
	opts := linkOptions{
		scheduled: true, autoCleanupMaxFiles: 100,
		failBelow: func(root string) string { return filepath.Join(root, "links") },
	}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		normal = filepath.Join(f.downloads, "old.mkv")
		writeFile(t, normal)
		writeFile(t, filepath.Join(f.links, "a.mkv"))
	})

	run := f.run(t)
	require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
	require.True(t, run.IdentityComplete)
	require.False(t, run.Partial)
	require.Contains(t, run.ErrorMessage, errLinkLost.Error())
	require.NoFileExists(t, normal)
	require.Equal(t, []linkRow{{path: "downloads/old.mkv", status: models.OrphanScanFileStatusDeleted}}, f.rows(t))
}

func TestLinkBaseDirs_AutoCleanupKeepsTheEmptyFoldersOfALinkBaseDirectory(t *testing.T) {
	var normal, gone string
	f := newLinkFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 100, abandonedDirs: true}, func(f *linkFixture) {
		normal = filepath.Join(f.downloads, "old.mkv")
		gone = filepath.Join(f.links, "TrackerA", "Gone")
		writeFile(t, normal)
		require.NoError(t, os.MkdirAll(gone, 0o750))
	})

	run := f.run(t)
	require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
	require.Equal(t, []linkRow{
		{path: "downloads/old.mkv", status: models.OrphanScanFileStatusDeleted},
		{path: "links/TrackerA", only: true, status: models.OrphanScanFileStatusKept},
		{path: "links/TrackerA/Gone", only: true, status: models.OrphanScanFileStatusKept},
	}, f.rows(t))
	require.NoFileExists(t, normal)
	require.DirExists(t, gone)
}

func TestLinkBaseDirs_ADiscFolderHoldingALinkBaseDirectoryIsNotOneRow(t *testing.T) {
	var linked string
	opts := linkOptions{
		scheduled: true, autoCleanupMaxFiles: 100,
		baseDirs: func(root string) string { return filepath.Join(root, "downloads", "Movie", "links") },
	}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.downloads, "Movie", "BDMV", "STREAM", "00001.m2ts"))
		linked = filepath.Join(f.downloads, "Movie", "links", "x.mkv")
		writeFile(t, linked)
	})

	run := f.run(t)
	require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
	require.DirExists(t, filepath.Join(f.downloads, "Movie", "links"))
	for _, row := range f.rows(t) {
		require.NotEqual(t, "downloads/Movie", row.path)
	}
}

func TestLinkBaseDirs_DeletionKeepsAFolderThatBecameALinkBaseDirectory(t *testing.T) {
	var later string
	f := newLinkFixture(t, linkOptions{abandonedDirs: true}, func(f *linkFixture) {
		later = filepath.Join(f.downloads, "later")
		require.NoError(t, os.MkdirAll(later, 0o750))
	})
	require.Equal(t, []linkRow{{path: "downloads/later", status: models.OrphanScanFileStatusPending}}, f.rows(t))

	f.instance.HardlinkBaseDir = later
	require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
	f.svc.WaitForRuns()

	require.DirExists(t, later)
	require.Equal(t, []linkRow{{path: "downloads/later", status: models.OrphanScanFileStatusSkipped}}, f.rows(t))
}
