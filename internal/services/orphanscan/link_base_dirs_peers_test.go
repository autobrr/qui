// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"os"
	"path/filepath"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func TestLinkBaseDirs_KeepTheFilesOfATorrentWithoutMetadata(t *testing.T) {
	show := func(root string) string { return filepath.Join(root, "links", "TrackerA", "Show") }
	build := func(f *linkFixture) {
		writeFile(t, filepath.Join(show(f.root), "e01.mkv"))
		writeFile(t, filepath.Join(f.links, "stray.mkv"))
	}

	t.Run("at the scan", func(t *testing.T) {
		f := newLinkFixture(t, linkOptions{magnetIn: show}, build)

		require.Equal(t, []linkRow{{path: "links/stray.mkv", only: true, status: models.OrphanScanFileStatusPending}}, f.rows(t))
	})

	t.Run("at the deletion", func(t *testing.T) {
		f := newLinkFixture(t, linkOptions{}, build)
		require.Len(t, f.rows(t), 2)

		f.extra = []qbt.Torrent{magnet(show(f.root))}
		require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
		f.svc.WaitForRuns()

		require.FileExists(t, filepath.Join(show(f.root), "e01.mkv"))
		require.FileExists(t, filepath.Join(f.links, "stray.mkv"))
	})
}

func TestLinkBaseDirs_AnUnreadablePeerOfOnlyALinkBaseDirectoryKeepsTheScanPathCleanup(t *testing.T) {
	var normal, shared string
	build := func(f *linkFixture) {
		normal = filepath.Join(f.downloads, "old.mkv")
		shared = filepath.Join(f.links, "TrackerB", "x.mkv")
		writeFile(t, normal)
		writeFile(t, shared)
		require.NoError(t, os.MkdirAll(filepath.Join(f.links, "TrackerB", "Gone"), 0o750))
	}
	inLinks := func(root string) string { return filepath.Join(root, "links", "TrackerB", "Peer") }

	t.Run("at the scan", func(t *testing.T) {
		f := newLinkFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 100, peerSavePath: inLinks, peerFails: true}, build)

		run := f.run(t)
		require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
		require.False(t, run.Partial)
		require.Contains(t, run.ErrorMessage, errPeerFiles.Error())
		require.NoFileExists(t, normal)
		require.FileExists(t, shared)
		require.Equal(t, []linkRow{{path: "downloads/old.mkv", status: models.OrphanScanFileStatusDeleted}}, f.rows(t))
	})

	t.Run("at the deletion", func(t *testing.T) {
		f := newLinkFixture(t, linkOptions{peerSavePath: inLinks, abandonedDirs: true}, build)
		require.Len(t, f.rows(t), 3)

		f.peerFails = true
		require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
		f.svc.WaitForRuns()

		require.NoFileExists(t, normal)
		require.FileExists(t, shared)
		require.Equal(t, []linkRow{
			{path: "downloads/old.mkv", status: models.OrphanScanFileStatusDeleted},
			{path: "links/TrackerB/Gone", only: true, status: models.OrphanScanFileStatusSkipped},
			{path: "links/TrackerB/x.mkv", only: true, status: models.OrphanScanFileStatusSkipped},
		}, f.rows(t))
		require.DirExists(t, filepath.Join(f.links, "TrackerB", "Gone"))
	})

	t.Run("a peer of a scan path", func(t *testing.T) {
		inDownloads := func(root string) string { return filepath.Join(root, "downloads", "peer") }
		f := newLinkFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 100, peerSavePath: inDownloads, peerFails: true}, build)

		run := f.run(t)
		require.Equal(t, models.OrphanScanRunStatusFailed, run.Status)
		require.Contains(t, run.ErrorMessage, errPeerFiles.Error())
		require.FileExists(t, normal)
	})
}

func TestLinkBaseDirs_AnUnreadablePeerDropsOnlyTheLinkBaseDirectoryItShares(t *testing.T) {
	opts := linkOptions{
		baseDirs:     func(root string) string { return filepath.Join(root, "links") + "," + filepath.Join(root, "links2") },
		peerSavePath: func(root string) string { return filepath.Join(root, "links", "TrackerB", "Peer") },
		peerFails:    true,
	}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.links, "TrackerB", "x.mkv"))
		writeFile(t, filepath.Join(f.root, "links2", "y.mkv"))
	})

	require.Equal(t, []linkRow{{path: "links2/y.mkv", only: true, status: models.OrphanScanFileStatusPending}}, f.rows(t))
}

func TestLinkBaseDirs_AnUnreadablePeerKeepsTheCleanupOfAScanPathInsideALinkBaseDirectory(t *testing.T) {
	for _, scheduled := range []bool{true, false} {
		t.Run(map[bool]string{true: "scheduled", false: "manual"}[scheduled], func(t *testing.T) {
			var old, gone string
			opts := linkOptions{
				peerSavePath: func(root string) string { return filepath.Join(root, "links", "TrackerB", "Peer") },
				peerFails:    true, scheduled: scheduled, autoCleanupMaxFiles: 100, abandonedDirs: true,
			}
			f := newLinkFixture(t, opts, func(f *linkFixture) {
				old = filepath.Join(f.links, "TrackerA", "old.mkv")
				gone = filepath.Join(f.links, "TrackerA", "Gone")
				require.NoError(t, os.MkdirAll(gone, 0o750))
				writeFile(t, old)
				writeFile(t, filepath.Join(f.links, "TrackerA", "kept.mkv"))
				f.extra = []qbt.Torrent{{Hash: hPlain, SavePath: filepath.Join(f.links, "TrackerA"), State: qbt.TorrentStatePausedUp}}
			})
			if !scheduled {
				require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
				f.svc.WaitForRuns()
			}

			require.Equal(t, models.OrphanScanRunStatusCompleted, f.run(t).Status, f.run(t).ErrorMessage)
			require.NoFileExists(t, old)
			require.NoDirExists(t, gone)
			require.Equal(t, []linkRow{
				{path: "links/TrackerA/Gone", status: models.OrphanScanFileStatusDeleted},
				{path: "links/TrackerA/old.mkv", status: models.OrphanScanFileStatusDeleted},
			}, f.rows(t))
		})
	}
}

func TestLinkBaseDirs_AnotherInstanceElsewhereLeavesTheScanPathsAlone(t *testing.T) {
	for _, linkOff := range []bool{true, false} {
		t.Run(map[bool]string{true: "no link base directory", false: "a link base directory"}[linkOff], func(t *testing.T) {
			var old, gone string
			opts := linkOptions{
				scheduled: true, autoCleanupMaxFiles: 100, abandonedDirs: true, peerFails: true,
				peerSavePath: func(root string) string { return filepath.Join(root, "peer") },
			}
			if linkOff {
				opts.baseDirs = func(string) string { return "" }
			} else {
				opts.baseDirs = func(root string) string { return filepath.Join(root, "nolinks") }
			}
			f := newLinkFixture(t, opts, func(f *linkFixture) {
				old = filepath.Join(f.downloads, "old.mkv")
				gone = filepath.Join(f.downloads, "Gone")
				writeFile(t, old)
				require.NoError(t, os.MkdirAll(gone, 0o750))
			})

			run := f.run(t)
			require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
			require.Empty(t, run.ErrorMessage)
			require.NoFileExists(t, old)
			require.NoDirExists(t, gone)
		})
	}
}

func TestLinkBaseDirs_TheRunSaysWhyADeletionKeptTheLinkRows(t *testing.T) {
	opts := linkOptions{peerSavePath: func(root string) string { return filepath.Join(root, "elsewhere") }, peerMagnet: true}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.downloads, "old.mkv"))
		writeFile(t, filepath.Join(f.links, "x.mkv"))
	})
	require.Empty(t, f.run(t).ErrorMessage)

	require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
	f.svc.WaitForRuns()

	run := f.run(t)
	require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status)
	require.Equal(t, 1, run.FilesDeleted)
	require.Equal(t, "Instance \"peer\" has a torrent in "+filepath.Join(f.root, "elsewhere")+
		" whose files qBittorrent cannot list yet, so rows from link base directories are kept."+
		" Wait until it lists them or remove the torrent, then run a new scan.", run.ErrorMessage)
}
