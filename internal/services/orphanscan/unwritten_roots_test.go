// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
)

func TestBuildFileMapFromTorrents_UnwrittenRoots(t *testing.T) {
	t.Parallel()

	base := t.TempDir()
	save := filepath.Join(base, "new")
	incomplete := filepath.Join(base, "incomplete")
	files := qbt.TorrentFiles{{Name: "Some.Show.S01.1080p-GRP/e01.mkv", Size: 1}, {Name: "Some.Show.S01.1080p-GRP/e02.mkv", Size: 1}}
	inIncomplete := filepath.Join(incomplete, "Some.Show.S01.1080p-GRP")

	tests := []struct {
		name      string
		torrents  []*qbt.Torrent
		unwritten []string
	}{
		{
			name: "queued at zero bytes",
			torrents: []*qbt.Torrent{{
				Hash: hPending, SavePath: save, ContentPath: inIncomplete, State: qbt.TorrentStateQueuedDl,
			}},
			unwritten: []string{incomplete, save},
		},
		{
			name: "stopped at zero bytes may still have its data on disk",
			torrents: []*qbt.Torrent{{
				Hash: hPending, SavePath: save, ContentPath: inIncomplete, State: qbt.TorrentStateStoppedDl,
			}},
		},
		{
			name: "paused at zero bytes may still have its data on disk",
			torrents: []*qbt.Torrent{{
				Hash: hPending, SavePath: save, ContentPath: inIncomplete, State: qbt.TorrentStatePausedDl,
			}},
		},
		{
			name: "paused with data in the incomplete folder",
			torrents: []*qbt.Torrent{{
				Hash: hPending, SavePath: save, ContentPath: inIncomplete,
				State: qbt.TorrentStatePausedDl, Completed: 4096, Downloaded: 8192, Progress: 0.197,
			}},
			unwritten: []string{save},
		},
		{
			name: "queued with checked data and nothing downloaded",
			torrents: []*qbt.Torrent{{
				Hash: hPending, SavePath: save, ContentPath: inIncomplete,
				State: qbt.TorrentStateQueuedDl, Completed: 4096,
			}},
			unwritten: []string{save},
		},
		{
			name:     "downloaded bytes without a finished piece",
			torrents: []*qbt.Torrent{{Hash: hPending, SavePath: save, State: qbt.TorrentStateStalledDl, Downloaded: 16384}},
		},
		{
			name: "stopped with data in the incomplete folder",
			torrents: []*qbt.Torrent{{
				Hash: hPending, SavePath: save, ContentPath: inIncomplete,
				State: qbt.TorrentStateStoppedDl, Completed: 4096, Downloaded: 8192, Progress: 0.197,
			}},
			unwritten: []string{save},
		},
		{
			name: "complete torrent whose content path differs keeps both roots",
			torrents: []*qbt.Torrent{{
				Hash: hPending, SavePath: save, ContentPath: inIncomplete,
				State: qbt.TorrentStateStalledUp, Completed: 4096, Downloaded: 4096,
			}},
		},
		{
			name: "shared with a torrent that has data",
			torrents: []*qbt.Torrent{
				{Hash: hPending, SavePath: save, State: qbt.TorrentStateQueuedDl},
				{Hash: hOther, SavePath: save, State: qbt.TorrentStatePausedUp},
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			filesByHash := make(map[string]qbt.TorrentFiles, len(tt.torrents))
			for _, torrent := range tt.torrents {
				filesByHash[torrent.Hash] = files
			}
			result, err := buildFileMapFromTorrents(fsops.HostPaths, tt.torrents, filesByHash, false)
			require.NoError(t, err)
			assert.Equal(t, tt.unwritten, result.unwrittenRoots)
		})
	}
}

func TestExecuteScan_UnwrittenSaveFolder(t *testing.T) {
	t.Parallel()

	queued := qbt.Torrent{Hash: hMissing, State: qbt.TorrentStateQueuedDl}

	tests := []struct {
		name        string
		covered     bool
		missing     qbt.Torrent
		caseVariant bool
		partial     bool
	}{
		{name: "queued, own root", missing: queued},
		{name: "queued, covered by the default save path", missing: queued, covered: true},
		{name: "missingFiles", missing: qbt.Torrent{Hash: hMissing, State: qbt.TorrentStateMissingFiles}, partial: true},
		{name: "queued beside a case variant another torrent wrote", missing: queued, caseVariant: true, partial: true},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			svc, store, presentRoot, missingRoot := newScanTestService(t)
			if tt.covered {
				require.NoError(t, os.MkdirAll(filepath.Dir(missingRoot), 0o755))
			}

			missing := tt.missing
			missing.SavePath = missingRoot
			torrents := []qbt.Torrent{{Hash: hPresent, SavePath: presentRoot, State: qbt.TorrentStatePausedUp}, missing}
			reported := missingRoot
			if tt.caseVariant {
				reported = filepath.Join(filepath.Dir(missingRoot), "Movies")
				torrents = append(torrents, qbt.Torrent{Hash: hOther, SavePath: reported, State: qbt.TorrentStatePausedUp})
				stubSync(svc).getTorrentFilesBatch = func(context.Context, int, []string) (map[string]qbt.TorrentFiles, error) {
					return map[string]qbt.TorrentFiles{
						hPresent: {{Name: "owned.mkv", Size: 1}},
						hMissing: {{Name: "unreachable.mkv", Size: 1}},
						hOther:   {{Name: "written.mkv", Size: 1}},
					}, nil
				}
			}
			stubSync(svc).getAllTorrents = func(context.Context, int) ([]qbt.Torrent, error) { return torrents, nil }

			defaults := DefaultSettings()
			_, err := store.UpsertSettings(t.Context(), &models.OrphanScanSettings{
				InstanceID: 1, Enabled: true, IgnorePaths: []string{},
				ScanIntervalHours: defaults.ScanIntervalHours, PreviewSort: defaults.PreviewSort,
				MaxFilesPerRun: defaults.MaxFilesPerRun, AutoCleanupMaxFiles: defaults.AutoCleanupMaxFiles,
				ScanDefaultSavePath: tt.covered,
			})
			require.NoError(t, err)

			run := runScanForTest(t, svc, store)

			assert.Equal(t, "completed", string(run.Status))
			assert.Contains(t, run.ScanPaths, filepath.Clean(missingRoot))
			assert.Equal(t, tt.partial, run.Partial, run.ErrorMessage)
			if tt.caseVariant {
				assert.NotContains(t, run.ErrorMessage, missingRoot)
			}
			if tt.partial {
				assert.Contains(t, run.ErrorMessage, reported)
			} else {
				assert.Empty(t, run.ErrorMessage)
			}
		})
	}
}

func TestExecuteScan_UnwrittenRootThatDedupeMergedWithAnotherSpelling(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name       string
		aliasState qbt.TorrentState
		partial    bool
	}{
		{name: "the other spelling is written", aliasState: qbt.TorrentStatePausedUp, partial: true},
		{name: "the other spelling is unwritten too", aliasState: qbt.TorrentStateQueuedDl},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			svc, store, presentRoot, aliasRoot := newScanTestService(t)
			queuedRoot := filepath.Join(filepath.Dir(aliasRoot), "Movies")
			presentInfo, err := local.NewBackend().Lstat(t.Context(), presentRoot)
			require.NoError(t, err)
			vanishedFolder, err := local.NewBackend().Lstat(t.Context(), t.TempDir())
			require.NoError(t, err)
			svc.backendPool = fsops.NewPool(stubInstanceGetter{}, &rootIdentityBackend{
				Backend: local.NewBackend(),
				infos:   map[string]*fsops.LstatInfo{presentRoot: presentInfo, queuedRoot: vanishedFolder, aliasRoot: vanishedFolder},
			})

			stubSync(svc).getAllTorrents = func(context.Context, int) ([]qbt.Torrent, error) {
				return []qbt.Torrent{
					{Hash: hPresent, SavePath: presentRoot, State: qbt.TorrentStatePausedUp},
					{Hash: hPending, SavePath: queuedRoot, State: qbt.TorrentStateQueuedDl},
					{Hash: hMissing, SavePath: aliasRoot, State: tt.aliasState},
				}, nil
			}
			stubSync(svc).getTorrentFilesBatch = func(context.Context, int, []string) (map[string]qbt.TorrentFiles, error) {
				return map[string]qbt.TorrentFiles{
					hPresent: {{Name: "owned.mkv", Size: 1}},
					hPending: {{Name: "queued.mkv", Size: 1}},
					hMissing: {{Name: "alias.mkv", Size: 1}},
				}, nil
			}
			setIgnorePaths(t, store, []string{})

			run := runScanForTest(t, svc, store)

			assert.Equal(t, "completed", string(run.Status))
			assert.Equal(t, []string{filepath.Clean(presentRoot), filepath.Clean(queuedRoot)}, run.ScanPaths)
			assert.Equal(t, tt.partial, run.Partial, run.ErrorMessage)
			if tt.partial {
				assert.Contains(t, run.ErrorMessage, queuedRoot)
			} else {
				assert.Empty(t, run.ErrorMessage)
			}
		})
	}
}

func TestExecuteScan_UnwrittenRootBesideACaseVariantThatDedupeMerged(t *testing.T) {
	t.Parallel()

	svc, store, presentRoot, missingRoot := newScanTestService(t)
	staging := filepath.Dir(missingRoot)
	writtenRoot := filepath.Join(staging, "NEW")
	aliasRoot := filepath.Join(staging, "New")
	queuedRoot := filepath.Join(staging, "new")
	require.NoError(t, os.MkdirAll(writtenRoot, 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(writtenRoot, "written.mkv"), []byte("x"), 0o600))
	presentInfo, err := local.NewBackend().Lstat(t.Context(), presentRoot)
	require.NoError(t, err)
	writtenInfo, err := local.NewBackend().Lstat(t.Context(), writtenRoot)
	require.NoError(t, err)
	svc.backendPool = fsops.NewPool(stubInstanceGetter{}, &rootIdentityBackend{
		Backend: local.NewBackend(),
		infos:   map[string]*fsops.LstatInfo{presentRoot: presentInfo, writtenRoot: writtenInfo, aliasRoot: writtenInfo},
	})

	stubSync(svc).getAllTorrents = func(context.Context, int) ([]qbt.Torrent, error) {
		return []qbt.Torrent{
			{Hash: hPresent, SavePath: presentRoot, State: qbt.TorrentStatePausedUp},
			{Hash: hOther, SavePath: writtenRoot, State: qbt.TorrentStatePausedUp},
			{Hash: hMissing, SavePath: aliasRoot, State: qbt.TorrentStatePausedUp},
			{Hash: hPending, SavePath: queuedRoot, State: qbt.TorrentStateQueuedDl},
		}, nil
	}
	stubSync(svc).getTorrentFilesBatch = func(context.Context, int, []string) (map[string]qbt.TorrentFiles, error) {
		return map[string]qbt.TorrentFiles{
			hPresent: {{Name: "owned.mkv", Size: 1}},
			hOther:   {{Name: "written.mkv", Size: 1}},
			hMissing: {{Name: "written.mkv", Size: 1}},
			hPending: {{Name: "queued.mkv", Size: 1}},
		}, nil
	}
	setIgnorePaths(t, store, []string{})

	run := runScanForTest(t, svc, store)

	assert.Equal(t, "completed", string(run.Status))
	assert.Equal(t, []string{filepath.Clean(presentRoot), filepath.Clean(writtenRoot), filepath.Clean(queuedRoot)}, run.ScanPaths)
	assert.False(t, run.Partial, run.ErrorMessage)
	assert.Empty(t, run.ErrorMessage)
}
