// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/notifications"
	"github.com/autobrr/qui/internal/testutil"
)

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
	require.Zero(t, run.FilesKept)
	require.NoFileExists(t, orphan)
	require.DirExists(t, filepath.Join(f.downloads, "links"))
}

func TestLinkBaseDirs_WalksEveryConfiguredDirectoryWithLinkModeOff(t *testing.T) {
	opts := linkOptions{
		linkModeOff: true,
		baseDirs: func(root string) string {
			return filepath.Join(root, "links") + " , ," + filepath.Join(root, "more") + ",relative/dir"
		},
	}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.links, "a.mkv"))
		writeFile(t, filepath.Join(f.root, "more", "b.mkv"))
	})

	require.Equal(t, []linkRow{
		{path: "links/a.mkv", only: true, status: models.OrphanScanFileStatusPending},
		{path: "more/b.mkv", only: true, status: models.OrphanScanFileStatusPending},
	}, f.rows(t))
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

func TestLinkBaseDirs_ADiscFolderHoldingALinkBaseDirectoryStaysWhole(t *testing.T) {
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
	require.FileExists(t, linked)
	require.FileExists(t, filepath.Join(f.downloads, "Movie", "BDMV", "STREAM", "00001.m2ts"))
	require.Contains(t, f.rows(t), linkRow{path: "downloads/Movie", status: models.OrphanScanFileStatusSkipped})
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

func TestLinkBaseDirs_ConfirmDeletesTheRowsOfAScanWithOnlyLinkBaseDirectories(t *testing.T) {
	var linked string
	f := newLinkFixture(t, linkOptions{noTorrents: true, noDefaultSavePath: true}, func(f *linkFixture) {
		linked = filepath.Join(f.links, "TrackerA", "x.mkv")
		writeFile(t, linked)
	})
	require.Empty(t, f.run(t).ScanPaths)
	require.Equal(t, []linkRow{{path: "links/TrackerA/x.mkv", only: true, status: models.OrphanScanFileStatusPending}}, f.rows(t))

	require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
	f.svc.WaitForRuns()

	run := f.run(t)
	require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
	require.Equal(t, 1, run.FilesDeleted)
	require.NoFileExists(t, linked)
	require.DirExists(t, f.links)
}

func TestLinkBaseDirs_TheScanSaysThatALinkBaseDirectoryIsALink(t *testing.T) {
	base := func(root string) string {
		return filepath.Join(root, "linked") + "," + filepath.Join(root, "missing") + "," + filepath.Join(root, "links")
	}
	f := newLinkFixture(t, linkOptions{baseDirs: base}, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.links, "x.mkv"))
		testutil.SymlinkOrSkip(t, f.links, filepath.Join(f.root, "linked"))
	})

	run := f.run(t)
	require.Equal(t, models.OrphanScanRunStatusPreviewReady, run.Status)
	require.False(t, run.Partial)
	require.Contains(t, run.ErrorMessage, "Link base directory "+filepath.Join(f.root, "linked")+" is a symbolic link")
	require.Equal(t, []string{f.links}, run.LinkBaseDirs)
}

func TestLinkBaseDirs_AScheduledRunStoresAndReportsOnlyItsOwnKeptRows(t *testing.T) {
	for _, alsoScanPath := range []bool{true, false} {
		events := make(chan notifications.Event, 10)
		f := newLinkFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 100, events: events}, func(f *linkFixture) {
			writeFile(t, filepath.Join(f.links, "x.mkv"))
		})
		first := f.runID
		if alsoScanPath {
			writeFile(t, filepath.Join(f.downloads, "old.mkv"))
		}
		f.runID = f.scan(t, true)

		require.Contains(t, f.rows(t), linkRow{path: "links/x.mkv", only: true, status: models.OrphanScanFileStatusKept})
		earlier, err := f.store.ListFiles(t.Context(), first, 10, 0, "")
		require.NoError(t, err)
		require.Empty(t, earlier)
		require.Len(t, events, 2)
		for _, id := range []int64{first, f.runID} {
			run, err := f.store.GetRun(t.Context(), id)
			require.NoError(t, err)
			require.Equal(t, 1, run.FilesKept)
			require.Equal(t, 1, (<-events).OrphanScanFilesKept)
		}
	}
}

func TestExecuteScan_AScheduledRunWithoutAutoCleanupStaysForReview(t *testing.T) {
	for _, path := range []string{"links/x.mkv", "downloads/x.mkv"} {
		f := newLinkFixture(t, linkOptions{scheduled: true}, func(f *linkFixture) { writeFile(t, filepath.Join(f.root, path)) })
		require.Equal(t, models.OrphanScanRunStatusPreviewReady, f.run(t).Status, path)
		require.Equal(t, []linkRow{{path: path, only: path == "links/x.mkv", status: models.OrphanScanFileStatusPending}}, f.rows(t))
	}
}
