// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"path/filepath"
	"testing"
	"unicode/utf8"

	"github.com/autobrr/qui/internal/fsops"
)

func TestCleanPath_InvalidUTF8Preserved(t *testing.T) {
	t.Parallel()

	bad := string([]byte{0xff, 0xfe})
	if utf8.ValidString(bad) {
		t.Fatalf("expected test string to be invalid UTF-8")
	}

	p := filepath.Join("downloads", bad, "file.mkv")
	want := filepath.Clean(p)
	got := fsops.CleanPath(fsops.HostPaths, p)
	if got != want {
		t.Fatalf("expected invalid UTF-8 path preserved:\n  %q\n  %q", got, want)
	}
}

func TestFindScanRoot_CaseInsensitive(t *testing.T) {
	t.Parallel()

	sep := string(filepath.Separator)
	root := filepath.Join(sep, "downloads", "cross-seed", "trackername")
	path := filepath.Join(sep, "downloads", "cross-seed", "TrackerName", "Show.S01E01.mkv")

	got := findScanRoot(fsops.HostPaths, path, []string{root})
	if got != root {
		t.Fatalf("expected scan root %q, got %q", root, got)
	}
}
