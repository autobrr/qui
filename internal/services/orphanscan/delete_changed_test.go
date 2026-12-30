// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/autobrr/qui/internal/models"
	"github.com/stretchr/testify/require"
)

func TestModifiedBeyondTolerance_LocalUsesPersistedMicrosecondPrecision(t *testing.T) {
	stored := time.Date(2026, 12, 30, 12, 0, 0, 123456000, time.UTC)
	require.False(t, modifiedBeyondTolerance(&stored, stored.Add(789*time.Nanosecond), models.FilesystemModeLocal))
	require.True(t, modifiedBeyondTolerance(&stored, stored.Add(time.Microsecond), models.FilesystemModeLocal))
	require.False(t, modifiedBeyondTolerance(&stored, stored.Add(900*time.Millisecond), models.FilesystemModeRemote))
	require.True(t, modifiedBeyondTolerance(&stored, stored.Add(2*time.Second), models.FilesystemModeRemote))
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
