// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

//go:build !windows

package orphanscan

import (
	"os"
	"path/filepath"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func TestLinkBaseDirs_AnUnreadableDirectoryIsAWarningNotAPartialScan(t *testing.T) {
	for _, tc := range []struct {
		name       string
		unreadable func(links string) string
		mode       os.FileMode
	}{
		{"the link base directory", func(links string) string { return links }, 0},
		{"a folder below it", func(links string) string { return filepath.Join(links, "TrackerA") }, 0},
		{"a folder whose files cannot be looked up", func(links string) string { return filepath.Join(links, "TrackerA") }, 0o400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var normal, linked, locked string
			f := newLinkFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 100}, func(f *linkFixture) {
				normal = filepath.Join(f.downloads, "old.mkv")
				linked = filepath.Join(f.links, "x.mkv")
				writeFile(t, normal)
				writeFile(t, linked)
				writeFile(t, filepath.Join(f.links, "TrackerA", "y.mkv"))
				locked = tc.unreadable(f.links)
				require.NoError(t, os.Chmod(locked, tc.mode))
				t.Cleanup(func() { _ = os.Chmod(locked, 0o750) })
				if _, err := os.Lstat(filepath.Join(f.links, "TrackerA", "y.mkv")); err == nil {
					t.Skip("this user reads a folder without read permission")
				}
			})

			run := f.run(t)
			require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
			require.False(t, run.Partial)
			require.True(t, run.IdentityComplete)
			require.Contains(t, run.ErrorMessage, f.links)
			if locked != f.links {
				require.Contains(t, run.ErrorMessage, "The first path is "+locked)
			}
			require.Equal(t, []string{f.links}, run.LinkBaseDirs)
			require.Equal(t, 1, run.FilesDeleted)
			require.Zero(t, run.FilesKept)
			require.NoFileExists(t, normal)
			require.NoError(t, os.Chmod(locked, 0o750))
			require.FileExists(t, linked)
			require.Equal(t, []linkRow{{path: "downloads/old.mkv", status: models.OrphanScanFileStatusDeleted}}, f.rows(t))
		})
	}
}

func TestLinkBaseDirs_DoesNotEnterTheFolderOfATorrentWithoutMetadata(t *testing.T) {
	var locked string
	opts := linkOptions{magnetIn: func(root string) string { return filepath.Join(root, "links", "A") }}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.links, "x.mkv"))
		locked = filepath.Join(f.links, "A", "locked")
		writeFile(t, filepath.Join(locked, "y.mkv"))
		require.NoError(t, os.Chmod(locked, 0))
		t.Cleanup(func() { _ = os.Chmod(locked, 0o750) })
		if _, err := os.ReadDir(locked); err == nil {
			t.Skip("this user reads a folder without read permission")
		}
	})

	run := f.run(t)
	require.NotContains(t, run.ErrorMessage, "Could not read")
	require.Equal(t, []linkRow{{path: "links/x.mkv", only: true, status: models.OrphanScanFileStatusPending}}, f.rows(t))
}

func TestLinkBaseDirs_WalksALinkBaseDirectoryThatAScanPathReachesOnlyThroughALink(t *testing.T) {
	for _, tc := range []struct {
		name string
		save string
		link string
	}{
		{"the scan path is the link", "sym", "sym"},
		{"a link inside the scan path", "data", "data/sym"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			opts := linkOptions{
				noTorrents: true, noDefaultSavePath: true,
				baseDirs: func(root string) string { return filepath.Join(root, filepath.FromSlash(tc.link), "links") },
			}
			f := newLinkFixture(t, opts, func(f *linkFixture) {
				target := filepath.Join(f.root, "real")
				writeFile(t, filepath.Join(target, "links", "x.mkv"))
				link := filepath.Join(f.root, filepath.FromSlash(tc.link))
				require.NoError(t, os.MkdirAll(filepath.Dir(link), 0o750))
				require.NoError(t, os.Symlink(target, link))
				f.extra = []qbt.Torrent{{Hash: hPlain, SavePath: filepath.Join(f.root, filepath.FromSlash(tc.save)), State: qbt.TorrentStatePausedUp}}
			})

			require.Equal(t, []linkRow{{path: tc.link + "/links/x.mkv", only: true, status: models.OrphanScanFileStatusPending}}, f.rows(t))
		})
	}
}

func TestLinkBaseDirs_DeletionKeepsADiscFolderThatHoldsALinkBaseDirectoryThroughALink(t *testing.T) {
	var movie string
	f := newLinkFixture(t, linkOptions{}, func(f *linkFixture) {
		movie = filepath.Join(f.downloads, "Movie")
		writeFile(t, filepath.Join(movie, "BDMV", "index.bdmv"))
		writeFile(t, filepath.Join(movie, "BDMV", "STREAM", "00001.m2ts"))
	})
	require.Equal(t, []linkRow{{path: "downloads/Movie", status: models.OrphanScanFileStatusPending}}, f.rows(t))

	writeFile(t, filepath.Join(movie, "links", "x.mkv"))
	alias := filepath.Join(f.root, "alias")
	require.NoError(t, os.Symlink(f.downloads, alias))
	f.instance.HardlinkBaseDir = filepath.Join(alias, "Movie", "links")
	require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
	f.svc.WaitForRuns()

	require.FileExists(t, filepath.Join(movie, "links", "x.mkv"))
	require.Equal(t, []linkRow{{path: "downloads/Movie", status: models.OrphanScanFileStatusSkipped}}, f.rows(t))
}

func TestLinkBaseDirs_DeletionKeepsTheFilesOfAPeerThatReachesALinkBaseDirectoryThroughALink(t *testing.T) {
	var live string
	opts := linkOptions{peerSavePath: func(root string) string { return filepath.Join(root, "peer") }}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		live = filepath.Join(f.links, "TrackerB", "peer.mkv")
		writeFile(t, live)
		require.NoError(t, os.Symlink(filepath.Join(f.links, "TrackerB"), filepath.Join(f.root, "peer")))
	})
	require.Equal(t, []linkRow{{path: "links/TrackerB/peer.mkv", only: true, status: models.OrphanScanFileStatusPending}}, f.rows(t))

	require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
	f.svc.WaitForRuns()

	require.FileExists(t, live)
	require.Equal(t, []linkRow{{path: "links/TrackerB/peer.mkv", only: true, status: models.OrphanScanFileStatusSkipped}}, f.rows(t))
}

func TestLinkBaseDirs_ConfirmKeepsAFileThatAnotherInstanceWithoutFileListsReachesThroughALink(t *testing.T) {
	for _, tc := range []struct {
		name     string
		checking bool
		magnet   bool
	}{{"checking", true, false}, {"waiting for metadata", false, true}} {
		t.Run(tc.name, func(t *testing.T) {
			var live string
			opts := linkOptions{
				peerSavePath: func(root string) string { return filepath.Join(root, "peer") },
				peerChecking: tc.checking, peerMagnet: tc.magnet,
			}
			f := newLinkFixture(t, opts, func(f *linkFixture) {
				live = filepath.Join(f.links, "TrackerB", "peer.mkv")
				writeFile(t, live)
				require.NoError(t, os.Symlink(filepath.Join(f.links, "TrackerB"), filepath.Join(f.root, "peer")))
			})
			require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
			f.svc.WaitForRuns()

			require.FileExists(t, live)
			require.Equal(t, []linkRow{{path: "links/TrackerB/peer.mkv", only: true, status: models.OrphanScanFileStatusSkipped}}, f.rows(t))
		})
	}
}

func TestLinkBaseDirs_ScanPathRowsIgnoreAnUnsearchableInstanceElsewhere(t *testing.T) {
	for _, linkOff := range []bool{true, false} {
		t.Run(map[bool]string{true: "no link base directory", false: "a link base directory"}[linkOff], func(t *testing.T) {
			var locked, old, gone string
			opts := linkOptions{
				abandonedDirs: true,
				peerSavePath:  func(root string) string { return filepath.Join(root, "locked", "peer") },
				postBuild:     func(*linkFixture) { require.NoError(t, os.Chmod(locked, 0)) },
			}
			if linkOff {
				opts.baseDirs = func(string) string { return "" }
			}
			f := newLinkFixture(t, opts, func(f *linkFixture) {
				locked = filepath.Join(f.root, "locked")
				old = filepath.Join(f.downloads, "old.mkv")
				gone = filepath.Join(f.downloads, "Gone")
				writeFile(t, old)
				writeFile(t, filepath.Join(locked, "peer", "peer.mkv"))
				require.NoError(t, os.MkdirAll(gone, 0o750))
				t.Cleanup(func() { _ = os.Chmod(locked, 0o750) })
			})
			require.Contains(t, f.rows(t), linkRow{path: "downloads/Gone", status: models.OrphanScanFileStatusPending})
			require.False(t, f.run(t).Partial)

			require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
			f.svc.WaitForRuns()
			require.NoFileExists(t, old)
			require.NoDirExists(t, gone)
		})
	}
}

func TestLinkBaseDirs_WalksALinkBaseDirectoryBelowAFolderItCannotLookUp(t *testing.T) {
	var locked string
	opts := linkOptions{
		baseDirs:  func(root string) string { return filepath.Join(root, "downloads", "locked", "sub", "links") },
		postBuild: func(*linkFixture) { require.NoError(t, os.Chmod(locked, 0)) },
	}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		locked = filepath.Join(f.downloads, "locked")
		writeFile(t, filepath.Join(locked, "sub", "links", "x.mkv"))
		t.Cleanup(func() { _ = os.Chmod(locked, 0o750) })
	})
	if _, err := os.ReadDir(locked); err == nil {
		t.Skip("this user reads a folder without permission")
	}

	require.Contains(t, f.run(t).ErrorMessage, filepath.Join(locked, "sub", "links"))
}

func TestLinkBaseDirs_ALinkAboveTheScanPathDoesNotMakeTheLinkBaseDirectoryUnreached(t *testing.T) {
	opts := linkOptions{
		noTorrents: true, noDefaultSavePath: true,
		baseDirs: func(root string) string { return filepath.Join(root, "alias", "data", "links") },
	}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.root, "real", "data", "links", "x.mkv"))
		require.NoError(t, os.Symlink(filepath.Join(f.root, "real"), filepath.Join(f.root, "alias")))
		f.extra = []qbt.Torrent{{Hash: hPlain, SavePath: filepath.Join(f.root, "alias", "data"), State: qbt.TorrentStatePausedUp}}
	})

	require.Equal(t, []linkRow{{path: "alias/data/links/x.mkv", status: models.OrphanScanFileStatusPending}}, f.rows(t))
}

func TestLinkBaseDirs_ConfirmKeepsADiscFolderThatAnotherInstanceReachesThroughALink(t *testing.T) {
	var movie string
	opts := linkOptions{peerSavePath: func(root string) string { return filepath.Join(root, "peer") }}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		movie = filepath.Join(f.links, "Movie")
		writeFile(t, filepath.Join(movie, "BDMV", "index.bdmv"))
		writeFile(t, filepath.Join(movie, "BDMV", "STREAM", "00001.m2ts"))
		writeFile(t, filepath.Join(movie, "peer.mkv"))
		require.NoError(t, os.Symlink(movie, filepath.Join(f.root, "peer")))
	})
	require.Equal(t, []linkRow{{path: "links/Movie", only: true, status: models.OrphanScanFileStatusPending}}, f.rows(t))

	require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
	f.svc.WaitForRuns()

	require.DirExists(t, movie)
	require.Equal(t, []linkRow{{path: "links/Movie", only: true, status: models.OrphanScanFileStatusSkipped}}, f.rows(t))
}
