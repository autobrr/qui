// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/pkg/hardlink"
	"github.com/autobrr/qui/pkg/hardlinktree"
)

type slashBackend struct {
	fsops.Backend
	files   map[string]hardlink.FileID
	dirs    map[string]struct{}
	devices []string
	mu      sync.Mutex
	stats   []string
	plans   []hardlinktree.TreePlan
	removed int
	size    int64
}

func newSlashBackend(devices []string, files ...string) *slashBackend {
	b := &slashBackend{files: map[string]hardlink.FileID{}, dirs: map[string]struct{}{}, devices: devices}
	for i, f := range files {
		b.files[f] = testFileID(uint64(i + 1))
		for dir := path.Dir(f); ; dir = path.Dir(dir) {
			b.dirs[dir] = struct{}{}
			if dir == "/" {
				break
			}
		}
	}
	return b
}

func testFileID(n uint64) hardlink.FileID {
	return hardlink.UnixFileID(1, n)
}

func (b *slashBackend) Paths() fsops.PathDialect { return fsops.SlashPaths }

func (b *slashBackend) Lstat(_ context.Context, p string) (*fsops.LstatInfo, error) {
	b.mu.Lock()
	b.stats = append(b.stats, p)
	b.mu.Unlock()
	if _, ok := b.dirs[p]; ok {
		return &fsops.LstatInfo{Path: p, IsDir: true, Mode: fs.ModeDir, Nlinks: 1}, nil
	}
	if id, ok := b.files[p]; ok {
		size := b.size
		if size == 0 {
			size = 5
		}
		return &fsops.LstatInfo{Path: p, Size: size, FileID: id, Nlinks: 2}, nil
	}
	return nil, &fs.PathError{Op: "lstat", Path: p, Err: fs.ErrNotExist}
}

func (b *slashBackend) Stat(ctx context.Context, p string) (*fsops.LstatInfo, error) {
	return b.Lstat(ctx, p)
}

func (b *slashBackend) device(p string) string {
	p = path.Clean(p)
	for _, root := range b.devices {
		if p == root || strings.HasPrefix(p, strings.TrimSuffix(root, "/")+"/") {
			return root
		}
	}
	return ""
}

func (b *slashBackend) exists(p string) bool {
	_, isDir := b.dirs[p]
	_, isFile := b.files[p]
	return isDir || isFile
}

func (b *slashBackend) SameFilesystem(_ context.Context, p1, p2 string) (bool, error) {
	for _, p := range []string{p1, p2} {
		if !b.exists(p) {
			return false, &fs.PathError{Op: "stat", Path: p, Err: fs.ErrNotExist}
		}
	}
	dev := b.device(p1)
	return dev != "" && dev == b.device(p2), nil
}

func (b *slashBackend) MkdirAll(_ context.Context, p string, _ fs.FileMode) error {
	b.dirs[p] = struct{}{}
	return nil
}

func (b *slashBackend) HardlinkTree(_ context.Context, plan *hardlinktree.TreePlan) (*fsops.TreeCreateResult, error) {
	recorded := hardlinktree.TreePlan{RootDir: plan.RootDir, Files: append([]hardlinktree.FilePlan(nil), plan.Files...)}
	b.plans = append(b.plans, recorded)
	created := &fsops.TreeCreateResult{Created: len(plan.Files)}
	for _, f := range plan.Files {
		created.Files = append(created.Files, f.TargetPath)
	}
	return created, nil
}

func (b *slashBackend) RemoveTree(context.Context, *fsops.TreeCreateResult) error {
	b.removed++
	return nil
}

func (b *slashBackend) Remove(context.Context, string, fsops.RemoveOptions) error { return nil }

func (b *slashBackend) Mkdir(_ context.Context, p string, _ fs.FileMode) error {
	_, isDir := b.dirs[p]
	if _, isFile := b.files[p]; isDir || isFile {
		return &fs.PathError{Op: "mkdir", Path: p, Err: fs.ErrExist}
	}
	b.dirs[p] = struct{}{}
	return nil
}

func slashBackendParts(instance *models.Instance, backend fsops.Backend) Parts {
	instances := &mockInstanceStore{instances: map[int]*models.Instance{instance.ID: instance}}
	return Parts{Instances: instances, Sync: &rootlessSavePathSyncManager{}, BackendPool: fsops.NewPool(instances, backend)}
}

func TestPathDialect_LinkModePlan(t *testing.T) {
	tests := []struct {
		name         string
		preset       string
		baseDir      string
		savePath     string
		file         string
		existing     string
		wantRoot     string
		wantCategory string
	}{
		{
			name: "by-tracker", preset: "by-tracker", baseDir: "/data/hl", savePath: "/data/torrents",
			file: "Movie/movie.mkv", wantRoot: "/data/hl/Tracker", wantCategory: "/data/hl/tracker",
		},
		{
			name: "flat isolation folder", preset: "flat", baseDir: "/data/hl", savePath: "/data/torrents",
			file: "movie.mkv", wantRoot: "/data/hl/TorrentName", wantCategory: "/data/hl",
		},
		{
			name: "flat isolation folder taken", preset: "flat", baseDir: "/data/hl", savePath: "/data/torrents",
			file: "movie.mkv", existing: "/data/hl/TorrentName", wantRoot: "/data/hl/TorrentName--" + hash123[:8], wantCategory: "/data/hl",
		},
		{
			name: "backslash in save path", preset: "by-tracker", baseDir: "/data/hl", savePath: `/data/torrents\old`,
			file: "Movie/movie.mkv", wantRoot: "/data/hl/Tracker",
		},
		{
			name: "double slash base dir", preset: "by-tracker", baseDir: "//data/hl", savePath: "/data/torrents",
			file: "Movie/movie.mkv", wantRoot: "/data/hl/Tracker", wantCategory: "/data/hl/tracker",
		},
		{
			name: "by-tracker isolation folder", preset: "by-tracker", baseDir: "/data/hl", savePath: "/data/torrents",
			file: "movie.mkv", wantRoot: "/data/hl/Tracker/TorrentName", wantCategory: "/data/hl/tracker",
		},
		{
			name: "base dirs ranked by slash segments", preset: "flat", baseDir: `/data/a/b/links,/data/a\b/links`, savePath: `/data/a\b/x`,
			file: "file.mkv", wantRoot: `/data/a\b/links/TorrentName`,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			source := tt.savePath + "/" + tt.file
			backend := newSlashBackend([]string{"/data"}, source)
			if tt.existing != "" {
				backend.dirs[tt.existing] = struct{}{}
			}
			instance := &models.Instance{
				ID: 1, Name: "qbt1", HasLocalFilesystemAccess: true, UseHardlinks: true,
				HardlinkBaseDir: tt.baseDir, HardlinkDirPreset: tt.preset,
			}
			parts := slashBackendParts(instance, backend)
			adds := &adderFake{serviceSync: parts.Sync}
			parts.Sync = adds
			s := testService(t, parts)

			files := qbt.TorrentFiles{{Name: tt.file, Size: 5}}
			result := realInjection(s).singleAdd.processHardlinkMode(
				t.Context(),
				linkCheck(t, 1, hash123),
				CrossSeedCandidate{InstanceID: 1, InstanceName: "qbt1"},
				[]byte("torrent"), hash123, "TorrentName", &CrossSeedRequest{IndexerName: "Tracker"},
				&qbt.Torrent{Hash: "matched", ContentPath: path.Dir(source)},
				"exact", files, files,
				&qbt.TorrentProperties{SavePath: tt.savePath},
				"category", "category.cross",
			)

			require.True(t, result.Success, "result: %+v", result)
			require.Len(t, backend.plans, 1)
			require.Equal(t, hardlinktree.TreePlan{
				RootDir: tt.wantRoot,
				Files:   []hardlinktree.FilePlan{{SourcePath: source, TargetPath: tt.wantRoot + "/" + tt.file}},
			}, backend.plans[0])
			require.Len(t, adds.added, 1)
			require.Equal(t, tt.wantRoot, adds.added[0]["savepath"])
			if tt.wantCategory != "" {
				categorySavePath, ok := s.placement.createdCategories.Load("1:category.cross")
				require.True(t, ok)
				require.Equal(t, tt.wantCategory, categorySavePath)
			}
		})
	}
}

func TestPathDialect_ForEachLocalFileIDOnSlashSavePath(t *testing.T) {
	t.Parallel()

	backend := newSlashBackend([]string{"/data"}, "/data/tv/Show/ep1.mkv", "/data/tv/ep2.mkv")

	var ids []hardlink.FileID
	err := forEachLocalFileID(t.Context(), backend, "/data/tv", qbt.TorrentFiles{{Name: "Show/ep1.mkv"}, {Name: "ep2.mkv"}},
		func(id hardlink.FileID, _ uint64) bool {
			ids = append(ids, id)
			return true
		})
	require.NoError(t, err)
	require.Equal(t, []hardlink.FileID{testFileID(1), testFileID(2)}, ids)

	err = forEachLocalFileID(t.Context(), backend, "/data/tv", qbt.TorrentFiles{{Name: "../x"}},
		func(hardlink.FileID, uint64) bool { return true })
	require.ErrorContains(t, err, "cannot be resolved under the save path")
}

type batchSlashBackend struct {
	*slashBackend
	batches [][]string
}

func (b *batchSlashBackend) LstatBatch(ctx context.Context, paths []string) ([]*fsops.LstatInfo, []error) {
	b.batches = append(b.batches, paths)
	infos := make([]*fsops.LstatInfo, len(paths))
	errs := make([]error, len(paths))
	for i, p := range paths {
		infos[i], errs[i] = b.Lstat(ctx, p)
	}
	return infos, errs
}

func (b *batchSlashBackend) StatBatch(context.Context, []string) ([]*fsops.LstatInfo, []error) {
	panic("cross-seed does not use StatBatch")
}

func TestForEachLocalTorrentFileBatchesOnABatchBackend(t *testing.T) {
	t.Parallel()

	backend := &batchSlashBackend{slashBackend: newSlashBackend([]string{"/data"}, "/data/tv/ep1.mkv", "/data/tv/ep3.mkv")}
	files := qbt.TorrentFiles{{Name: "ep1.mkv"}, {Name: "../x"}, {Name: "ep2.mkv"}, {Name: "ep3.mkv"}}

	var ids []hardlink.FileID
	err := forEachLocalFileID(t.Context(), backend, "/data/tv", files, func(id hardlink.FileID, _ uint64) bool {
		ids = append(ids, id)
		return true
	})
	require.ErrorContains(t, err, "cannot be resolved under the save path")
	require.Equal(t, []hardlink.FileID{testFileID(1), testFileID(2)}, ids, "a missing file is skipped")
	want := []string{"/data/tv/ep1.mkv", "/data/tv/ep2.mkv", "/data/tv/ep3.mkv"}
	require.Equal(t, [][]string{want}, backend.batches, "one batch of the files that resolve")
	require.Equal(t, want, backend.stats, "no Lstat outside the batch")
}

func TestPathDialect_ManualMatchPreview(t *testing.T) {
	t.Parallel()

	backend := newSlashBackend([]string{"/"}, "/data/torrents/Movie/movie.mkv")
	instance := &models.Instance{
		ID: 1, Name: "qbt1", HasLocalFilesystemAccess: true, UseHardlinks: true,
		HardlinkBaseDir: "/links", HardlinkDirPreset: "by-tracker",
	}
	s := testService(t, slashBackendParts(instance, backend))

	files := qbt.TorrentFiles{{Name: "Movie/movie.mkv", Size: 5}}
	got, ok := s.placement.linkSavePathPreview(t.Context(), backend, instance, nil,
		singleAddTorrent{name: "Movie", files: files, trackerDomain: "tracker.example"},
		&qbt.Torrent{SavePath: "/data/torrents"}, files)
	require.True(t, ok)
	require.Equal(t, "/links/tracker.example", got)
}

func TestPathDialect_ManualMatchPreviewMapsTheRoute(t *testing.T) {
	t.Parallel()

	backend := newSlashBackend([]string{"/"}, "/data/torrents/Movie/movie.mkv")
	instance := &models.Instance{
		ID: 1, Name: "lib", HasLocalFilesystemAccess: true, UseHardlinks: true,
		HardlinkBaseDir: "/links", HardlinkDirPreset: "by-instance",
	}
	s := testService(t, slashBackendParts(instance, backend))
	route := &candidateRoute{
		rows:      []models.CrossSeedRouteRow{{BaseDir: "/links", MappedPath: "/seeds-data"}},
		crossSeed: &models.Instance{ID: 2, Name: "seeds"},
	}

	files := qbt.TorrentFiles{{Name: "Movie/movie.mkv", Size: 5}}
	got, ok := s.placement.linkSavePathPreview(t.Context(), backend, instance, route,
		singleAddTorrent{name: "Movie", files: files, trackerDomain: "tracker.example"},
		&qbt.Torrent{SavePath: "/data/torrents"}, files)
	require.True(t, ok)
	require.Equal(t, "/seeds-data/seeds", got)
}

func TestApplySeasonPackWebhook_RetriesNextBaseDirAfterCrossDeviceError(t *testing.T) {
	tests := []struct {
		name        string
		manual      bool
		allFail     bool
		wantApplied bool
	}{
		{name: "cross-device", wantApplied: true},
		{name: "manual assemble cross-device", manual: true, wantApplied: true},
		{name: "every base dir cross-device", allFail: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			fix := newSeasonPackFixture(t)
			root := t.TempDir()
			first, second := filepath.Join(root, "hl1"), filepath.Join(root, "hl2")
			inst := &models.Instance{
				ID: 1, Name: "Test", IsActive: true, HasLocalFilesystemAccess: true, UseHardlinks: true,
				HardlinkBaseDir: first + ", " + second,
			}
			hashes := []string{"e01", "e02", "e03", "e04"}
			files := seasonPackEpisodeFiles(t, fix.torrentData, hashes...)
			torrents := make([]qbt.Torrent, 0, len(fix.packFiles))
			for i, fileName := range fix.packFiles {
				source := filepath.Join(root, "tv", fileName)
				require.NoError(t, os.MkdirAll(filepath.Dir(source), 0o755))
				require.NoError(t, os.WriteFile(source, make([]byte, files[hashes[i]][0].Size), 0o600))
				torrents = append(torrents, qbt.Torrent{Hash: hashes[i], Name: strings.TrimSuffix(fileName, filepath.Ext(fileName)), ContentPath: source, Progress: 1.0})
			}
			baseSM := newMultiFakeSyncManager(map[int][]qbt.Torrent{inst.ID: torrents}, map[int]*models.Instance{inst.ID: inst})
			baseSM.files = files
			crossDevice := []string{first}
			if tt.allFail {
				crossDevice = append(crossDevice, second)
			}
			sync := &seasonPackSyncManager{fakeSyncManager: baseSM}
			instances := &fakeInstanceStore{instances: map[int]*models.Instance{inst.ID: inst}}
			adds := &adderFake{serviceSync: sync}
			s := testService(t, Parts{
				Instances:      instances,
				Sync:           adds,
				SeasonPackRuns: &stubSeasonPackRunStore{},
				Settler:        idleSettler(sync),
				BackendPool:    fsops.NewPool(instances, &faultyLinkBackend{Backend: local.NewBackend(), crossDevice: crossDevice}),
				Settings:       defaultSettings(true, 0.75),
			})

			if tt.manual {
				resp, err := s.ApplyManualAssemble(t.Context(), &ManualAssembleRequest{
					InstanceID: inst.ID, TorrentData: fix.torrentData, TargetHashes: hashes,
				})
				require.NoError(t, err)
				require.True(t, resp.Applied, "%+v", resp)
				require.Equal(t, second, resp.Destination, "the response names the dir that was used")
				require.NoDirExists(t, filepath.Join(first, fix.packName))
				return
			}
			resp, err := s.ApplySeasonPackWebhook(t.Context(), &SeasonPackApplyRequest{
				TorrentName: fix.packName,
				TorrentData: fix.torrentData,
				InstanceIDs: []int{inst.ID},
			})

			require.NoError(t, err)
			require.Equal(t, tt.wantApplied, resp.Applied, "%+v", resp)
			require.NoDirExists(t, filepath.Join(first, fix.packName), "the partial tree is rolled back")
			if tt.wantApplied {
				require.Equal(t, second, adds.added[0]["savepath"])
				require.FileExists(t, filepath.Join(second, fix.packName, fix.packFiles[0]))
			} else {
				require.Equal(t, "link_failed", resp.Reason)
				require.Empty(t, adds.added)
				require.NoDirExists(t, filepath.Join(second, fix.packName))
			}
		})
	}
}

func TestPathDialect_SeasonPackPlan(t *testing.T) {
	tests := []struct {
		name     string
		preset   string
		baseDir  string
		wantRoot string
		wantDir  string
	}{
		{name: "by-tracker", preset: "by-tracker", baseDir: "/data/hl", wantRoot: "/data/hl/tracker.example.com", wantDir: "/data/hl/tracker.example.com"},
		{name: "flat double slash", preset: "flat", baseDir: "//data/hl", wantDir: "/data/hl"},
		{name: "missing base dir under a slash parent", preset: "flat", baseDir: "/data/hl/new", wantDir: "/data/hl/new"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			fix := newSeasonPackFixture(t)
			inst := &models.Instance{
				ID: 1, Name: "SlashInst", IsActive: true, HasLocalFilesystemAccess: true, UseHardlinks: true,
				HardlinkBaseDir: tt.baseDir, HardlinkDirPreset: tt.preset,
			}
			hashes := []string{"e01", "e02", "e03", "e04"}
			sources := make([]string, 0, len(fix.packFiles))
			torrents := make([]qbt.Torrent, 0, len(fix.packFiles))
			for i, fileName := range fix.packFiles {
				source := "/data/tv/" + fileName
				sources = append(sources, source)
				torrents = append(torrents, qbt.Torrent{Hash: hashes[i], Name: strings.TrimSuffix(fileName, path.Ext(fileName)), ContentPath: source, Progress: 1.0})
			}
			backend := newSlashBackend([]string{"/data"}, sources...)
			backend.dirs["/data/hl"] = struct{}{}

			baseSM := newMultiFakeSyncManager(map[int][]qbt.Torrent{inst.ID: torrents}, map[int]*models.Instance{inst.ID: inst})
			baseSM.files = seasonPackEpisodeFiles(t, fix.torrentData, hashes...)
			sm := &seasonPackSyncManager{fakeSyncManager: baseSM}
			instances := &fakeInstanceStore{instances: map[int]*models.Instance{inst.ID: inst}}
			adds := &adderFake{serviceSync: sm}
			s := testService(t, Parts{
				Instances:   instances,
				Sync:        adds,
				BackendPool: fsops.NewPool(instances, backend), Settings: defaultSettings(true, 0.75),
			})

			resp, err := s.ApplySeasonPackWebhook(t.Context(), &SeasonPackApplyRequest{
				TorrentName: fix.packName,
				TorrentData: fix.torrentData,
				InstanceIDs: []int{inst.ID},
			})

			require.NoError(t, err)
			require.True(t, resp.Applied, "%+v", resp)
			require.Len(t, backend.plans, 1)
			want := make([]hardlinktree.FilePlan, 0, len(fix.packFiles))
			for i, fileName := range fix.packFiles {
				want = append(want, hardlinktree.FilePlan{SourcePath: sources[i], TargetPath: tt.wantDir + "/" + fix.packName + "/" + fileName})
			}
			require.ElementsMatch(t, want, backend.plans[0].Files)
			if tt.wantRoot != "" {
				require.Equal(t, tt.wantRoot, backend.plans[0].RootDir)
				require.Equal(t, tt.wantRoot, adds.added[0]["savepath"])
			}
		})
	}
}
