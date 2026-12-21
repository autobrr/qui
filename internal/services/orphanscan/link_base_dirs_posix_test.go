// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

//go:build !windows

package orphanscan

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func TestLinkBaseDirs_AnUnreadableDirectoryIsANoteNotAPartialScan(t *testing.T) {
	for _, tc := range []struct {
		name       string
		unreadable func(links string) string
	}{
		{"the link base directory", func(links string) string { return links }},
		{"a folder below it", func(links string) string { return filepath.Join(links, "TrackerA") }},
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
				require.NoError(t, os.Chmod(locked, 0))
				t.Cleanup(func() { _ = os.Chmod(locked, 0o750) })
				if _, err := os.ReadDir(locked); err == nil {
					t.Skip("this user reads a folder without read permission")
				}
			})

			run := f.run(t)
			require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
			require.False(t, run.Partial)
			require.True(t, run.IdentityComplete)
			require.Empty(t, run.ErrorMessage)
			require.Contains(t, run.LinkBaseDirNote, f.links)
			require.Equal(t, 1, run.FilesDeleted)
			require.Zero(t, run.FilesKept)
			require.NoFileExists(t, normal)
			require.NoError(t, os.Chmod(locked, 0o750))
			require.FileExists(t, linked)
			require.Equal(t, []linkRow{{path: "downloads/old.mkv", status: models.OrphanScanFileStatusDeleted}}, f.rows(t))
		})
	}
}
