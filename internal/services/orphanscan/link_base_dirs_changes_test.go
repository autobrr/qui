// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
)

type changeAtRemove struct {
	fsops.Backend
	path   string
	change func()
}

func (b changeAtRemove) Remove(ctx context.Context, path string, opts fsops.RemoveOptions) error {
	err := b.Backend.Remove(ctx, path, opts)
	if path == b.path {
		b.change()
	}
	return err
}

func TestLinkBaseDirs_ADeletionKeepsFoldersOnceTheLinkBaseDirectoriesChange(t *testing.T) {
	for name, tc := range map[string]struct {
		change func(f *linkFixture)
		status models.OrphanScanFileStatus
		reason string
	}{
		"no change": {func(*linkFixture) {}, models.OrphanScanFileStatusDeleted, ""},
		"a new link base directory": {func(f *linkFixture) {
			stubSync(f.svc).listInstances = func(context.Context) ([]*models.Instance, error) {
				changed := *f.instance
				changed.HardlinkBaseDir += "," + filepath.Join(f.downloads, "Movie", "BDMV", "links")
				return []*models.Instance{&changed}, nil
			}
		}, models.OrphanScanFileStatusSkipped, "the link base directories changed during the deletion, run a new scan"},
		"an unreadable instance": {func(f *linkFixture) {
			stubSync(f.svc).listInstances = func(context.Context) ([]*models.Instance, error) { return nil, errors.New("read failed") }
		}, models.OrphanScanFileStatusFailed, "reload the link base directories: read failed"},
	} {
		t.Run(name, func(t *testing.T) {
			f := newLinkFixture(t, linkOptions{abandonedDirs: true}, func(f *linkFixture) {
				writeFile(t, filepath.Join(f.downloads, "A.mkv"))
				writeFile(t, filepath.Join(f.downloads, "Movie", "BDMV", "index.bdmv"))
				empty := filepath.Join(f.downloads, "empty")
				require.NoError(t, os.Mkdir(empty, 0o750))
				old := time.Now().Add(-48 * time.Hour)
				require.NoError(t, os.Chtimes(empty, old, old))
			})
			f.svc.backendPool = fsops.NewPool(linkInstanceGetter{f.instance}, changeAtRemove{
				local.NewBackend(), filepath.Join(f.downloads, "A.mkv"), func() { tc.change(f) },
			})
			require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
			f.svc.WaitForRuns()

			require.NoFileExists(t, filepath.Join(f.downloads, "A.mkv"))
			files, err := f.store.ListFiles(t.Context(), f.runID, 10, 0, "")
			require.NoError(t, err)
			require.Len(t, files, 3)
			for _, file := range files {
				if filepath.Base(file.FilePath) == "A.mkv" {
					continue
				}
				_, err := os.Stat(file.FilePath)
				require.Equal(t, tc.status, file.Status, file.FilePath)
				require.Equal(t, tc.status == models.OrphanScanFileStatusDeleted, errors.Is(err, os.ErrNotExist), file.FilePath)
				require.Equal(t, tc.reason, file.ErrorMessage, file.FilePath)
			}
		})
	}
}

func TestLinkBaseDirs_ARunThatDoesNotCompleteLeavesTheEarlierKeptRows(t *testing.T) {
	for _, alsoScanPath := range []bool{true, false} {
		f := newLinkFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 100, failSQL: `
			CREATE TRIGGER reject_second BEFORE UPDATE OF status ON orphan_scan_runs
			WHEN NEW.status = 'completed' AND EXISTS (SELECT 1 FROM orphan_scan_runs WHERE status = 'completed')
			BEGIN SELECT RAISE(ABORT, 'completion write failed'); END`}, func(f *linkFixture) {
			writeFile(t, filepath.Join(f.links, "x.mkv"))
		})
		first := f.runID
		if alsoScanPath {
			writeFile(t, filepath.Join(f.downloads, "old.mkv"))
		}
		f.runID = f.scan(t, true)
		require.NotEqual(t, models.OrphanScanRunStatusCompleted, f.run(t).Status)
		require.Equal(t, 1, f.run(t).FilesKept)

		earlier, err := f.store.ListFiles(t.Context(), first, 10, 0, "")
		require.NoError(t, err)
		require.Len(t, earlier, 1)
		require.Equal(t, models.OrphanScanFileStatusKept, earlier[0].Status)
	}
}

type changeAtListing struct {
	fsops.Backend
	listed *bool
}

func (b changeAtListing) WalkDir(ctx context.Context, root string, opts fsops.WalkOptions) (<-chan fsops.WalkEntry, error) {
	*b.listed = true
	return b.Backend.WalkDir(ctx, root, opts)
}

func (b changeAtListing) ReadDir(ctx context.Context, path string) ([]fsops.DirEntry, error) {
	*b.listed = true
	return b.Backend.ReadDir(ctx, path)
}

func TestLinkBaseDirs_AFolderIsKeptWhenTheLinkBaseDirectoriesChangeDuringItsChecks(t *testing.T) {
	for name, remove := range map[string]func(context.Context, string, string, *protectedPaths, fsops.Backend) (deleteDisposition, error){
		"disc folder":  safeDeleteTarget,
		"empty folder": safeDeleteEmptyDir,
	} {
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			target := filepath.Join(root, "Movie")
			require.NoError(t, os.Mkdir(target, 0o750))
			listed := false
			backend := changeAtListing{local.NewBackend(), &listed}
			protected, err := newProtectedPaths(backend.Paths(), nil, nil)
			require.NoError(t, err)
			protected.linkBaseDirsChanged = func(context.Context) (bool, error) { return listed, nil }

			disposition, err := remove(t.Context(), root, target, protected, backend)
			require.NoError(t, err)
			require.Equal(t, deleteDispositionSkippedLinkBaseDirsChanged, disposition)
			require.DirExists(t, target)
		})
	}
}

func TestExecuteScan_AScheduledRunWithoutAutoCleanupStaysForReview(t *testing.T) {
	for _, path := range []string{"links/x.mkv", "downloads/x.mkv"} {
		f := newLinkFixture(t, linkOptions{scheduled: true}, func(f *linkFixture) { writeFile(t, filepath.Join(f.root, path)) })
		require.Equal(t, models.OrphanScanRunStatusPreviewReady, f.run(t).Status, path)
		require.Equal(t, []linkRow{{path: path, only: path == "links/x.mkv", status: models.OrphanScanFileStatusPending}}, f.rows(t))
	}
}

func TestLinkBaseDirs_AScheduledRunThatCannotBeReadKeepsNothing(t *testing.T) {
	f := newLinkFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 100, failSQL: `
		CREATE TRIGGER corrupt AFTER UPDATE OF files_found ON orphan_scan_runs
		BEGIN UPDATE orphan_scan_runs SET scan_paths = 'unreadable' WHERE id = NEW.id; END;
		CREATE TRIGGER repair AFTER UPDATE OF status ON orphan_scan_runs WHEN NEW.status = 'failed'
		BEGIN UPDATE orphan_scan_runs SET scan_paths = '[]' WHERE id = NEW.id; END`}, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.links, "x.mkv"))
	})
	require.Equal(t, models.OrphanScanRunStatusFailed, f.run(t).Status)
	require.Equal(t, []linkRow{{path: "links/x.mkv", only: true, status: models.OrphanScanFileStatusPending}}, f.rows(t))
}

func TestExecuteScan_AScheduledRunThatIsGoneEndsWithoutACleanup(t *testing.T) {
	for _, path := range []string{"links/x.mkv", "downloads/x.mkv"} {
		f := newLinkFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 100, failSQL: `
			CREATE TRIGGER gone AFTER UPDATE OF files_found ON orphan_scan_runs
			BEGIN DELETE FROM orphan_scan_runs WHERE id = NEW.id; END`}, func(f *linkFixture) {
			writeFile(t, filepath.Join(f.root, path))
		})
		require.Nil(t, f.run(t))
		require.FileExists(t, filepath.Join(f.root, path))
	}
}

func TestLinkBaseDirs_AnSSHChangeDuringAScheduledScanKeepsNothing(t *testing.T) {
	f := newModeFixture(t, "orphanscan-link-rows-ssh-change-scan", models.FilesystemModeRemote, nil)
	f.setTier(models.SSHTierExec)
	links := t.TempDir()
	writeFile(t, filepath.Join(links, "x.mkv"))
	require.NoError(t, os.Remove(f.orphan))
	f.instance.inst.HardlinkBaseDir = links
	f.svc.beforePreviewReady = func() { require.NoError(t, f.svc.ChangeSSH(t.Context(), 1, func() error { return nil })) }

	run := f.scan(t, "scheduled")
	require.Equal(t, models.OrphanScanRunStatusFailed, run.Status)
	require.Equal(t, ScanModeChangedMessage, run.ErrorMessage)
	require.Equal(t, 1, run.LinkBaseDirFiles)
	require.Zero(t, run.FilesKept)
}

func TestLinkBaseDirs_ARunThatKeepsNothingLeavesTheEarlierKeptRows(t *testing.T) {
	f := newLinkFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 100}, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.links, "x.mkv"))
	})
	first := f.runID
	require.NoError(t, os.Remove(filepath.Join(f.links, "x.mkv")))
	writeFile(t, filepath.Join(f.downloads, "old.mkv"))
	f.runID = f.scan(t, true)
	require.Equal(t, []linkRow{{path: "downloads/old.mkv", status: models.OrphanScanFileStatusDeleted}}, f.rows(t))

	f.runID = first
	require.Equal(t, []linkRow{{path: "links/x.mkv", only: true, status: models.OrphanScanFileStatusKept}}, f.rows(t))
}
