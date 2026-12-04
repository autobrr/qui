// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func TestScanProgress_ReportsTheSavingStageWithEveryWalkedFile(t *testing.T) {
	t.Parallel()

	f := newModeFixture(t, "orphanscan-progress", models.FilesystemModeLocal, nil)
	root := filepath.Dir(f.orphan)
	for i := range 5 {
		require.NoError(t, os.WriteFile(filepath.Join(root, fmt.Sprintf("Show.S01E0%d.1080p-GRP.mkv", i+1)), []byte("x"), 0o600))
	}

	runIDs := make(chan int64, 1)
	type reading struct {
		progress ScanProgress
		ok       bool
	}
	readings := make(chan reading, 1)
	f.svc.beforePreviewReady = func() {
		progress, ok := f.svc.ScanProgress(<-runIDs)
		readings <- reading{progress, ok}
	}

	runID, err := f.svc.TriggerScan(t.Context(), 1, "manual")
	require.NoError(t, err)
	runIDs <- runID
	got := <-readings
	f.svc.runs.Wait()

	require.True(t, got.ok)
	require.Equal(t, ScanProgress{
		Stage:        ScanStageSaving,
		Torrents:     1,
		RootsDone:    1,
		RootsTotal:   1,
		FilesSeen:    7,
		OrphansFound: 6,
	}, got.progress)
	require.Equal(t, "preview_ready", f.run(t, runID).Status)

	_, ok := f.svc.ScanProgress(runID)
	require.False(t, ok, "a finished run has no progress")
}
