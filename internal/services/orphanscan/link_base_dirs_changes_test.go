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
		change  func(f *linkFixture)
		deleted bool
		reason  string
	}{
		"no change": {func(*linkFixture) {}, true, ""},
		"a new link base directory": {func(f *linkFixture) {
			stubSync(f.svc).listInstances = func(context.Context) ([]*models.Instance, error) {
				changed := *f.instance
				changed.HardlinkBaseDir += "," + filepath.Join(f.downloads, "Movie", "BDMV", "links")
				return []*models.Instance{&changed}, nil
			}
		}, false, "the link base directories changed during the deletion, run a new scan"},
		"an unreadable instance": {func(f *linkFixture) {
			stubSync(f.svc).listInstances = func(context.Context) ([]*models.Instance, error) { return nil, errors.New("read failed") }
		}, false, "reload the link base directories: read failed"},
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
				require.Equal(t, tc.deleted, errors.Is(err, os.ErrNotExist), file.FilePath)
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
