// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func TestLinkBaseDirs_ConfirmKeepsTheLinkRowsWhenAnotherInstanceCannotBeRead(t *testing.T) {
	var normal, linked string
	opts := linkOptions{peerSavePath: func(root string) string { return filepath.Join(root, "peer") }}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		normal = filepath.Join(f.downloads, "old.mkv")
		linked = filepath.Join(f.links, "x.mkv")
		writeFile(t, normal)
		writeFile(t, linked)
	})
	run := f.run(t)
	require.Empty(t, run.ErrorMessage)
	require.Len(t, f.rows(t), 2)

	f.peerFails = true
	require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
	f.svc.WaitForRuns()

	require.NoFileExists(t, normal)
	require.FileExists(t, linked)
	require.Equal(t, []linkRow{
		{path: "downloads/old.mkv", status: models.OrphanScanFileStatusDeleted},
		{path: "links/x.mkv", only: true, status: models.OrphanScanFileStatusSkipped},
	}, f.rows(t))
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

func TestLinkBaseDirs_ConfirmKeepsTheLinkRowsWhileAnInstanceTheScanReadIsChecking(t *testing.T) {
	var linked string
	opts := linkOptions{
		peerSavePath: func(root string) string { return filepath.Join(root, "links", "TrackerB", "Peer") },
		peerChecking: true,
	}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		linked = filepath.Join(f.links, "x.mkv")
		writeFile(t, linked)
	})
	require.Equal(t, []linkRow{{path: "links/x.mkv", only: true, status: models.OrphanScanFileStatusPending}}, f.rows(t))

	require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
	f.svc.WaitForRuns()

	require.FileExists(t, linked)
	require.Equal(t, []linkRow{{path: "links/x.mkv", only: true, status: models.OrphanScanFileStatusSkipped}}, f.rows(t))
}

func TestLinkRowGuard_AnSSHChangeFailsADeletionWhoseRowsAllStay(t *testing.T) {
	f := newModeFixture(t, "orphanscan-link-rows-ssh-change", models.FilesystemModeRemote, nil)
	f.setTier(models.SSHTierExec)
	links := t.TempDir()
	writeFile(t, filepath.Join(links, "x.mkv"))
	require.NoError(t, os.Remove(f.orphan))
	f.instance.inst.HardlinkBaseDir = links
	list := stubSync(f.svc).getAllTorrents
	stubSync(f.svc).getAllTorrents = func(ctx context.Context, id int) ([]qbt.Torrent, error) {
		torrents, err := list(ctx, id)
		return append(torrents, magnet(filepath.Join(t.TempDir(), "elsewhere"))), err
	}
	run := f.scan(t, "manual")
	require.Equal(t, models.OrphanScanRunStatusPreviewReady, run.Status, run.ErrorMessage)
	require.Equal(t, 1, run.LinkBaseDirFiles)

	replacePinOnFileMap(t, f)
	f.svc.executeDeletion(t.Context(), 1, run.ID, deleteEveryRow)

	failed := f.run(t, run.ID)
	require.Equal(t, models.OrphanScanRunStatusFailed, failed.Status)
	require.Equal(t, FilesystemModeChangedMessage, failed.ErrorMessage)
	require.FileExists(t, filepath.Join(links, "x.mkv"))
}

func TestLinkRowGuard_AnSSHChangeSkipsTheRowsThatDoNotStay(t *testing.T) {
	f := newModeFixture(t, "orphanscan-link-rows-ssh-change-skip", models.FilesystemModeRemote, nil)
	f.setTier(models.SSHTierExec)
	require.NoError(t, os.Mkdir(filepath.Join(filepath.Dir(f.orphan), "Gone"), 0o750))
	settings, err := f.store.GetSettings(t.Context(), 1)
	require.NoError(t, err)
	settings.DeleteAbandonedDirs = true
	_, err = f.store.UpsertSettings(t.Context(), settings)
	require.NoError(t, err)
	run := f.scan(t, "manual")
	rows, err := f.store.GetFilesForDeletion(t.Context(), run.ID)
	require.NoError(t, err)
	require.Len(t, rows, 2)

	replacePinOnFileMap(t, f)
	f.svc.executeDeletion(t.Context(), 1, run.ID, deleteEveryRow)

	require.Equal(t, models.OrphanScanRunStatusFailed, f.run(t, run.ID).Status)
	rows, err = f.store.ListFiles(t.Context(), run.ID, 100, 0, "")
	require.NoError(t, err)
	for _, row := range rows {
		require.Equal(t, models.OrphanScanFileStatusSkipped, row.Status)
	}
}

func TestLinkRowGuard_ADeletionWithoutRowsDoesNotAskAboutTheSSHSettings(t *testing.T) {
	f := newModeFixture(t, "orphanscan-no-rows-ssh-change", models.FilesystemModeRemote, nil)
	f.setTier(models.SSHTierExec)
	run := f.scan(t, "manual")
	rows, err := f.store.GetFilesForDeletion(t.Context(), run.ID)
	require.NoError(t, err)
	for _, row := range rows {
		require.NoError(t, f.store.UpdateFileStatus(t.Context(), row.ID, "skipped", ""))
	}

	replacePinOnFileMap(t, f)
	f.svc.executeDeletion(t.Context(), 1, run.ID, deleteEveryRow)

	require.Equal(t, models.OrphanScanRunStatusCompleted, f.run(t, run.ID).Status)
}
