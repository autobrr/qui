// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func TestLinkBaseDirs_ListNothingInTheFolderOfATorrentWithoutMetadata(t *testing.T) {
	pending := func(path string) linkRow {
		return linkRow{path: path, only: true, status: models.OrphanScanFileStatusPending}
	}
	for folder, want := range map[string][]linkRow{
		"links/TrackerA": {pending("links/Gone"), pending("links/stray.mkv")},
		".":              {},
	} {
		opts := linkOptions{abandonedDirs: true, magnetIn: func(root string) string { return filepath.Join(root, filepath.FromSlash(folder)) }}
		f := newLinkFixture(t, opts, func(f *linkFixture) {
			writeFile(t, filepath.Join(f.links, "TrackerA", "e01.mkv"))
			writeFile(t, filepath.Join(f.links, "stray.mkv"))
			require.NoError(t, os.Mkdir(filepath.Join(f.links, "Gone"), 0o750))
		})
		require.Equal(t, want, f.rows(t), folder)
	}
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
