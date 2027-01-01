// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestModifiedSinceScan_ComparesAtTheCoarsestPrecision(t *testing.T) {
	stored := time.Date(2026, 12, 30, 12, 0, 20, 123456000, time.UTC)
	wholeSecond := stored.Truncate(time.Second)
	require.False(t, modifiedSinceScan(&stored, stored.Add(789*time.Nanosecond), models.FilesystemModeLocal))
	require.True(t, modifiedSinceScan(&stored, stored.Add(time.Microsecond), models.FilesystemModeLocal))
	require.False(t, modifiedSinceScan(&stored, wholeSecond, models.FilesystemModeRemote))
	require.True(t, modifiedSinceScan(&stored, wholeSecond.Add(time.Second), models.FilesystemModeRemote))
}

func TestExecuteDeletion_SkipsFileChangedSinceScan(t *testing.T) {
	var orphan string
	f := newOrphanOnlyFixture(t, "orphanscan-delete-changed-file", orphanOnlyOptions{}, func(defaultSavePath string) {
		orphan = filepath.Join(defaultSavePath, "loose", "notes.txt")
		writeFile(t, orphan)
	})
	require.Contains(t, fileStatuses(t, f.store, f.runID), orphan, "the scan lists it")

	require.NoError(t, os.WriteFile(orphan, []byte(strings.Repeat("n", 1050)), 0o600))
	f.svc.executeDeletion(t.Context(), 1, f.runID)

	require.FileExists(t, orphan)
	require.Contains(t, fileStatuses(t, f.store, f.runID)[orphan], "skipped: file changed since the scan")
}

func TestExecuteDeletion_SkipsFileReplacedByDirectory(t *testing.T) {
	var orphan string
	f := newOrphanOnlyFixture(t, "orphanscan-delete-file-to-dir", orphanOnlyOptions{}, func(defaultSavePath string) {
		orphan = filepath.Join(defaultSavePath, "loose", "notes.txt")
		writeFile(t, orphan)
	})
	require.Contains(t, fileStatuses(t, f.store, f.runID), orphan, "the scan lists it")

	require.NoError(t, os.Remove(orphan))
	writeFile(t, filepath.Join(orphan, "new.txt"))
	f.svc.executeDeletion(t.Context(), 1, f.runID)

	require.FileExists(t, filepath.Join(orphan, "new.txt"))
	require.Equal(t, "skipped: file is now a directory", fileStatuses(t, f.store, f.runID)[orphan])
}

func TestExecuteDeletion_SkipsDiscUnitChangedSinceScan(t *testing.T) {
	var unit string
	f := newOrphanOnlyFixture(t, "orphanscan-delete-changed-disc", orphanOnlyOptions{}, func(defaultSavePath string) {
		unit = filepath.Join(defaultSavePath, "Movie")
		writeFile(t, filepath.Join(unit, "BDMV", "STREAM", "00000.m2ts"))
	})
	require.Contains(t, fileStatuses(t, f.store, f.runID), unit, "the scan lists the disc unit")

	writeFile(t, filepath.Join(unit, "BDMV", "STREAM", "00001.m2ts"))
	f.svc.executeDeletion(t.Context(), 1, f.runID)

	require.FileExists(t, filepath.Join(unit, "BDMV", "STREAM", "00001.m2ts"))
	require.Contains(t, fileStatuses(t, f.store, f.runID)[unit], "skipped: disc unit changed since the scan")
}

func TestExecuteDeletion_SkipsFileWithOnlyANewModificationTime(t *testing.T) {
	var orphan string
	f := newOrphanOnlyFixture(t, "orphanscan-delete-same-size", orphanOnlyOptions{}, func(defaultSavePath string) {
		orphan = filepath.Join(defaultSavePath, "loose", "notes.txt")
		writeFile(t, orphan)
		backdate(t, orphan)
	})
	require.Contains(t, fileStatuses(t, f.store, f.runID), orphan, "the scan lists it")

	writeFile(t, orphan)
	f.svc.executeDeletion(t.Context(), 1, f.runID)

	require.FileExists(t, orphan)
	require.Equal(t, "skipped: file changed since the scan: modification time differs", fileStatuses(t, f.store, f.runID)[orphan])
	run, err := f.store.GetRun(t.Context(), f.runID)
	require.NoError(t, err)
	require.Equal(t, "completed", string(run.Status), "a skipped file must not fail the run")
}

func TestExecuteDeletion_SkipsFileReplacedBySymlink(t *testing.T) {
	var orphan, target string
	f := newOrphanOnlyFixture(t, "orphanscan-delete-file-to-symlink", orphanOnlyOptions{}, func(defaultSavePath string) {
		orphan = filepath.Join(defaultSavePath, "loose", "notes.txt")
		writeFile(t, orphan)
		target = filepath.Join(filepath.Dir(defaultSavePath), "store", "notes.txt")
		writeFile(t, target)
	})
	require.Contains(t, fileStatuses(t, f.store, f.runID), orphan, "the scan lists it")

	require.NoError(t, os.Remove(orphan))
	symlinkOrSkip(t, target, orphan)
	f.svc.executeDeletion(t.Context(), 1, f.runID)

	_, err := os.Lstat(orphan)
	require.NoError(t, err, "the link survives")
	require.Equal(t, "skipped: path is no longer a regular file", fileStatuses(t, f.store, f.runID)[orphan])
}

func TestExecuteDeletion_SkipsDiscUnitWithANewFileInsideTheGracePeriod(t *testing.T) {
	var unit string
	f := newOrphanOnlyFixture(t, "orphanscan-delete-disc-grace", orphanOnlyOptions{gracePeriodMinutes: 10}, func(defaultSavePath string) {
		unit = filepath.Join(defaultSavePath, "Movie")
		stream := filepath.Join(unit, "BDMV", "STREAM", "00000.m2ts")
		writeFile(t, stream)
		backdate(t, stream)
	})
	require.Contains(t, fileStatuses(t, f.store, f.runID), unit, "the scan lists the disc unit")

	added := filepath.Join(unit, "BDMV", "STREAM", "00001.m2ts")
	writeFile(t, added)
	f.svc.executeDeletion(t.Context(), 1, f.runID)

	require.FileExists(t, added)
	require.Contains(t, fileStatuses(t, f.store, f.runID)[unit], "skipped: disc unit changed since the scan")
}

func TestExecuteDeletion_DeletesUnchangedDiscUnitWithAliasedFile(t *testing.T) {
	var unit string
	wrapBackend := func(b fsops.Backend, defaultSavePath string) fsops.Backend {
		bdmv := filepath.Join(defaultSavePath, "Movie", "BDMV")
		return &aliasWalkBackend{Backend: b, ids: sameFile(
			filepath.Join(bdmv, "STREAM", "00001.m2ts"),
			filepath.Join(bdmv, "view", "STREAM", "00001.m2ts"),
		)}
	}
	f := newOrphanOnlyFixture(t, "orphanscan-delete-disc-alias", orphanOnlyOptions{wrapBackend: wrapBackend}, func(defaultSavePath string) {
		unit = filepath.Join(defaultSavePath, "Movie")
		writeFile(t, filepath.Join(unit, "BDMV", "index.bdmv"))
		writeFile(t, filepath.Join(unit, "BDMV", "STREAM", "00001.m2ts"))
		writeFile(t, filepath.Join(unit, "BDMV", "view", "STREAM", "00001.m2ts"))
	})
	require.Contains(t, fileStatuses(t, f.store, f.runID), unit, "the scan lists the disc unit")

	f.svc.executeDeletion(t.Context(), 1, f.runID)

	require.Equal(t, "deleted: ", fileStatuses(t, f.store, f.runID)[unit])
	require.NoDirExists(t, unit)
}

func TestExecuteDeletion_DeletesUnchangedEntriesWithNanosecondTimes(t *testing.T) {
	runDeletesUnchangedEntriesWithNanosecondTimes(t, testdb.NewMigratedSQLite)
}

func TestExecuteDeletion_DeletesUnchangedEntriesWithNanosecondTimesPostgresIntegration(t *testing.T) {
	runDeletesUnchangedEntriesWithNanosecondTimes(t, testdb.NewMigratedPostgres)
}

func runDeletesUnchangedEntriesWithNanosecondTimes(t *testing.T, newDB func(testing.TB, string) *database.DB) {
	t.Helper()

	var orphan, unit string
	f := newOrphanOnlyFixture(t, "orphanscan-delete-nanoseconds", orphanOnlyOptions{newDB: newDB}, func(defaultSavePath string) {
		orphan = filepath.Join(defaultSavePath, "loose", "notes.txt")
		unit = filepath.Join(defaultSavePath, "Movie")
		stream := filepath.Join(unit, "BDMV", "STREAM", "00000.m2ts")
		modified := time.Date(2026, 12, 30, 12, 0, 0, 123456789, time.UTC)
		for _, path := range []string{orphan, stream} {
			writeFile(t, path)
			require.NoError(t, os.Chtimes(path, modified, modified))
		}
	})

	f.svc.executeDeletion(t.Context(), 1, f.runID)

	statuses := fileStatuses(t, f.store, f.runID)
	require.Equal(t, "deleted: ", statuses[orphan])
	require.Equal(t, "deleted: ", statuses[unit])
	require.NoFileExists(t, orphan)
	require.NoDirExists(t, unit)
}

func TestExecuteDeletion_UnreadableDiscUnitFails(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("permission-based read failure is not reproducible via chmod on Windows")
	}
	if os.Geteuid() == 0 {
		t.Skip("root bypasses permission checks")
	}

	var unit string
	f := newOrphanOnlyFixture(t, "orphanscan-delete-disc-unreadable", orphanOnlyOptions{}, func(defaultSavePath string) {
		unit = filepath.Join(defaultSavePath, "Movie")
		writeFile(t, filepath.Join(unit, "BDMV", "STREAM", "00000.m2ts"))
	})
	require.Contains(t, fileStatuses(t, f.store, f.runID), unit, "the scan lists the disc unit")

	require.NoError(t, os.Chmod(unit, 0o000))
	t.Cleanup(func() { _ = os.Chmod(unit, 0o750) })
	f.svc.executeDeletion(t.Context(), 1, f.runID)

	require.DirExists(t, unit)
	require.Contains(t, fileStatuses(t, f.store, f.runID)[unit], "failed: read directory")
}
