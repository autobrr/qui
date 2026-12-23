// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/notifications"
	"github.com/autobrr/qui/internal/testutil"
)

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
	require.Equal(t, []string{filepath.Join(f.root, "linked"), f.links}, run.LinkBaseDirs)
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

func TestLinkBaseDirs_APartialRunWithOnlyLinkRowsReportsThemOnce(t *testing.T) {
	for _, failSQL := range []string{"", `CREATE TRIGGER reject BEFORE UPDATE OF files_found ON orphan_scan_runs WHEN NEW.files_kept = 0
		BEGIN SELECT RAISE(ABORT, 'write failed'); END`} {
		events := make(chan notifications.Event, 10)
		opts := linkOptions{scheduled: true, autoCleanupMaxFiles: 100, events: events, missingSavePath: true, failSQL: failSQL}
		f := newLinkFixture(t, opts, func(f *linkFixture) { writeFile(t, filepath.Join(f.links, "x.mkv")) })

		run := f.run(t)
		require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status)
		require.True(t, run.Partial)
		require.Len(t, events, 1)
		event := <-events
		require.True(t, event.OrphanScanPartial)
		require.Equal(t, 1, event.OrphanScanFilesFound)
		require.Equal(t, 1, run.FilesFound)
		require.Equal(t, 1, event.OrphanScanFilesKept)
		require.Equal(t, run.ErrorMessage, event.ErrorMessage)
	}
}
