// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	"github.com/autobrr/qui/internal/fsops"
)

func TestWalkScanRoot_GracePeriodBoundary(t *testing.T) {
	root := t.TempDir()
	protected := newTestProtected(t, fsops.HostPaths, nil, nil)
	synctest.Test(t, func(t *testing.T) {
		cutoff := time.Now().Add(-time.Hour)
		want := filepath.Join(root, "eligible.mkv")
		backend := &fakeWalkBackend{Backend: newTestBackend(), entries: []fsops.WalkEntry{
			{Path: filepath.Join(root, "recent.mkv"), ModTime: cutoff.Add(time.Nanosecond)},
			{Path: want, ModTime: cutoff},
		}}

		orphans, _, err := walkScanRoot(t.Context(), root, protected, time.Hour, 0, backend, nil)
		if err != nil {
			t.Fatal(err)
		}
		if len(orphans) != 1 || orphans[0].Path != want {
			t.Fatalf("got %v, want only the file exactly one hour old", orphans)
		}
	})
}

func TestWalkScanRoot_MaxFilesBoundary(t *testing.T) {
	root := t.TempDir()
	protected := newTestProtected(t, fsops.HostPaths, nil, nil)
	first := filepath.Join(root, "first.mkv")
	backend := &fakeWalkBackend{Backend: newTestBackend(), entries: []fsops.WalkEntry{
		{Path: first},
		{Path: filepath.Join(root, "second.mkv")},
	}}

	orphans, truncated, err := walkScanRoot(t.Context(), root, protected, 0, 1, backend, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !truncated || len(orphans) != 1 || orphans[0].Path != first {
		t.Fatalf("got %v, truncated = %t, want only the first file and truncation", orphans, truncated)
	}
}
