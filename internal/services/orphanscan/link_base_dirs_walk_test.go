// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"os"
	"path/filepath"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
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
		require.NoFileExists(t, filepath.Join(f.links, "stray.mkv"))
	})
}

func TestLinkBaseDirs_FailsTheRunWhenItCannotSaveTheLinkBaseDirectories(t *testing.T) {
	opts := linkOptions{failSQL: `
		CREATE TRIGGER reject_link_base_dirs BEFORE UPDATE OF link_base_dirs ON orphan_scan_runs
		BEGIN SELECT RAISE(ABORT, 'link base dirs write failed'); END`}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.links, "a.mkv"))
	})

	run := f.run(t)
	require.Equal(t, models.OrphanScanRunStatusFailed, run.Status)
	require.Contains(t, run.ErrorMessage, "link base dirs write failed")
}

func TestLinkBaseDirs_DeletionKeepsADiscFolderThatNowHoldsALinkBaseDirectory(t *testing.T) {
	var movie string
	f := newLinkFixture(t, linkOptions{}, func(f *linkFixture) {
		movie = filepath.Join(f.downloads, "Movie")
		writeFile(t, filepath.Join(movie, "BDMV", "index.bdmv"))
		writeFile(t, filepath.Join(movie, "BDMV", "STREAM", "00001.m2ts"))
	})
	require.Equal(t, []linkRow{{path: "downloads/Movie", status: models.OrphanScanFileStatusPending}}, f.rows(t))

	links := filepath.Join(movie, "links")
	writeFile(t, filepath.Join(links, "x.mkv"))
	f.instance.HardlinkBaseDir = links
	require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
	f.svc.WaitForRuns()

	require.FileExists(t, filepath.Join(links, "x.mkv"))
	require.Equal(t, []linkRow{{path: "downloads/Movie", status: models.OrphanScanFileStatusSkipped}}, f.rows(t))
}

func TestLinkBaseDirs_WalksACaseVariantOfAScanPathOrOfAnotherLinkBaseDirectory(t *testing.T) {
	for _, tc := range []struct {
		name     string
		baseDirs func(root string) string
		files    []string
	}{
		{"a case variant of a scan path", func(root string) string { return filepath.Join(root, "Downloads") }, []string{"Downloads/x.mkv"}},
		{"two case variants of one name", func(root string) string {
			return filepath.Join(root, "links") + "," + filepath.Join(root, "Links")
		}, []string{"Links/b.mkv", "links/a.mkv"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newLinkFixture(t, linkOptions{baseDirs: tc.baseDirs}, func(f *linkFixture) {
				for _, file := range tc.files {
					writeFile(t, filepath.Join(f.root, filepath.FromSlash(file)))
				}
			})
			if _, err := os.Stat(filepath.Join(f.root, "DOWNLOADS")); err == nil {
				t.Skip("this filesystem folds the case of names")
			}

			var want []linkRow
			for _, file := range tc.files {
				want = append(want, linkRow{path: file, only: true, status: models.OrphanScanFileStatusPending})
			}
			require.Equal(t, want, f.rows(t))
		})
	}
}

func TestLinkBaseDirs_ScanOnlyTheLinkBaseDirectories(t *testing.T) {
	for _, tc := range []struct {
		name   string
		opts   linkOptions
		status models.OrphanScanRunStatus
		kept   int
	}{
		{"no torrent and no default save path", linkOptions{noTorrents: true, noDefaultSavePath: true}, models.OrphanScanRunStatusCompleted, 1},
		{"ignore paths cover every scan path", linkOptions{ignorePaths: func(root string) []string { return []string{filepath.Join(root, "downloads")} }}, models.OrphanScanRunStatusCompleted, 1},
		{"a scan path that waits on a checking torrent", linkOptions{noTorrents: true, noDefaultSavePath: true, checkingIn: func(root string) string { return filepath.Join(root, "checking") }}, models.OrphanScanRunStatusCompleted, 1},
		{"no scan path and no link base directory on disk", linkOptions{noTorrents: true, noDefaultSavePath: true, baseDirs: func(root string) string { return filepath.Join(root, "missing") }}, models.OrphanScanRunStatusFailed, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tc.opts.scheduled, tc.opts.autoCleanupMaxFiles = true, 100
			f := newLinkFixture(t, tc.opts, func(f *linkFixture) {
				writeFile(t, filepath.Join(f.links, "x.mkv"))
			})

			run := f.run(t)
			require.Equal(t, tc.status, run.Status, run.ErrorMessage)
			require.Equal(t, tc.kept, run.FilesKept)
			require.FileExists(t, filepath.Join(f.links, "x.mkv"))
		})
	}
}

func TestLinkBaseDirs_ProgressCountsTheLinkBaseDirectories(t *testing.T) {
	f := newLinkFixture(t, linkOptions{}, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.downloads, "old.mkv"))
		writeFile(t, filepath.Join(f.links, "a.mkv"))
		writeFile(t, filepath.Join(f.links, "b.mkv"))
	})

	require.Equal(t, 2, f.progress.RootsTotal)
	require.Equal(t, 2, f.progress.RootsDone)
	require.Equal(t, 3, f.progress.OrphansFound)
}

func TestDedupeOrphans_KeepsTheScanPathRowOfAKey(t *testing.T) {
	scan := OrphanFile{Path: "/data/downloads/x.mkv", Size: 1}
	link := OrphanFile{Path: "/data/Downloads/x.mkv", Size: 9, LinkBaseDirOnly: true}
	bigger := OrphanFile{Path: "/data/DOWNLOADS/x.mkv", Size: 5}
	for _, tc := range []struct {
		name string
		in   []OrphanFile
		want OrphanFile
	}{
		{"link row after the scan path row", []OrphanFile{scan, link}, scan},
		{"link row before the scan path row", []OrphanFile{link, scan}, scan},
		{"two scan path rows", []OrphanFile{scan, bigger}, OrphanFile{Path: scan.Path, Size: 5}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, []OrphanFile{tc.want}, dedupeOrphans(fsops.SlashPaths, tc.in))
		})
	}
}
