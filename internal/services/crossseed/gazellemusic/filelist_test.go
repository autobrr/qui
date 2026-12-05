// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package gazellemusic

import (
	"math"
	"slices"
	"testing"
)

func TestParseFileList(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name     string
		filePath string
		fileList string
		declared int64
		want     []FileEntry
		wantErr  bool
	}{
		{
			name:     "multi-disc with RED HTML entities",
			filePath: "Artist &amp; Band - Caf&#233; (2020) [FLAC]",
			fileList: "CD1/01 - Caf&#233; &amp; Bar.flac{{{1000}}}|||CD2/01 - O&#039;Clock.flac{{{2000}}}|||cover.jpg{{{500}}}|||empty.nfo{{{0}}}",
			declared: 3500,
			want: []FileEntry{
				{Path: "Artist & Band - Café (2020) [FLAC]/CD1/01 - Café & Bar.flac", Size: 1000},
				{Path: "Artist & Band - Café (2020) [FLAC]/CD2/01 - O'Clock.flac", Size: 2000},
				{Path: "Artist & Band - Café (2020) [FLAC]/cover.jpg", Size: 500},
				{Path: "Artist & Band - Café (2020) [FLAC]/empty.nfo", Size: 0},
			},
		},
		{
			name:     "zero declared size rejected",
			filePath: "Album",
			fileList: "01.flac{{{0}}}",
			declared: 0,
			wantErr:  true,
		},
		{
			name:     "max int64 entry size allowed",
			filePath: "Album",
			fileList: "01.flac{{{9223372036854775807}}}",
			declared: math.MaxInt64,
			want:     []FileEntry{{Path: "Album/01.flac", Size: math.MaxInt64}},
		},
		{
			name:     "empty fileList rejected",
			filePath: "Album",
			fileList: "",
			declared: 1000,
			wantErr:  true,
		},
		{
			name:     "negative size rejected",
			filePath: "Album",
			fileList: "01 - Track.flac{{{-10}}}",
			declared: 1000,
			wantErr:  true,
		},
		{
			name:     "size sum mismatch rejected",
			filePath: "Album",
			fileList: "01 - Track.flac{{{1000}}}",
			declared: 1001,
			wantErr:  true,
		},
		{
			name:     "posix traversal rejected",
			filePath: "Album",
			fileList: "../01 - Track.flac{{{1000}}}",
			declared: 1000,
			wantErr:  true,
		},
		{
			name:     "windows traversal rejected",
			filePath: "Album",
			fileList: `C:\01 - Track.flac{{{1000}}}`,
			declared: 1000,
			wantErr:  true,
		},
		{
			name:     "duplicate path rejected",
			filePath: "Album",
			fileList: "01.flac{{{500}}}|||01.flac{{{500}}}",
			declared: 1000,
			wantErr:  true,
		},
		{
			name:     "ancestor collision rejected",
			filePath: "Album",
			fileList: "CD1{{{500}}}|||CD1/01.flac{{{500}}}",
			declared: 1000,
			wantErr:  true,
		},
		{
			name:     "nested slash in filePath rejected",
			filePath: "Album/Sub",
			fileList: "01.flac{{{1000}}}",
			declared: 1000,
			wantErr:  true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			got, err := ParseFileList(tt.filePath, tt.fileList, tt.declared)
			if tt.wantErr {
				if err == nil {
					t.Fatalf("expected error, got %+v", got)
				}
				return
			}
			if err != nil {
				t.Fatalf("ParseFileList: %v", err)
			}
			if !slices.Equal(got, tt.want) {
				t.Fatalf("got %+v, want %+v", got, tt.want)
			}
		})
	}
	for _, p := range []string{"A:", "Z:", "a:", "z:"} {
		if !isWindowsPathPrefix(p) {
			t.Fatalf("isWindowsPathPrefix(%q) = false, want true", p)
		}
	}
	for _, p := range []string{"a", "@:", "[:", "`:", "{:"} {
		if isWindowsPathPrefix(p) {
			t.Fatalf("isWindowsPathPrefix(%q) = true, want false", p)
		}
	}
}

func TestPairMusicFiles(t *testing.T) {
	t.Parallel()

	t.Run("tie-breaks equal-size tracks across subfolders, track prefixes, punctuation, and zero-width spaces while pairing exact sidecars", func(t *testing.T) {
		t.Parallel()
		target := []FileEntry{
			{Path: "OPS Album/cd1/01. Still Water!.flac", Size: 1000},
			{Path: "OPS Album/cd2/01. Still Water!.flac", Size: 1000},
			{Path: "OPS Album/Quiet Sky.flac", Size: 2000},
			{Path: "OPS Album/Morning Light.flac", Size: 2000},
			{Path: "OPS Album/Completely Different Name.flac", Size: 3000},
			{Path: "OPS Album/cover.jpg", Size: 1500},
			{Path: "OPS Album/exact.cue", Size: 300},
			{Path: "OPS Album/album.log", Size: 400},
		}
		local := []FileEntry{
			{Path: "RED Album/CD1/01 - Still\u200B Water.flac", Size: 1000},
			{Path: "RED Album/CD2/01 - Still\u200B Water.flac", Size: 1000},
			{Path: "RED Album/03 - Quiet Sky.flac", Size: 2000},
			{Path: "RED Album/04 - Morning Light.flac", Size: 2000},
			{Path: "RED Album/Original Title.flac", Size: 3000},
			{Path: "RED Album/cover.jpg", Size: 500},
			{Path: "RED Album/exact.cue", Size: 300},
			{Path: "RED Album/spare-booklet.pdf", Size: 50_000_000},
		}
		pairs, err := PairMusicFiles(target, local)
		if err != nil {
			t.Fatalf("PairMusicFiles: %v", err)
		}
		want := map[string]string{
			"OPS Album/cd1/01. Still Water!.flac":      "RED Album/CD1/01 - Still\u200B Water.flac",
			"OPS Album/cd2/01. Still Water!.flac":      "RED Album/CD2/01 - Still\u200B Water.flac",
			"OPS Album/Quiet Sky.flac":                 "RED Album/03 - Quiet Sky.flac",
			"OPS Album/Morning Light.flac":             "RED Album/04 - Morning Light.flac",
			"OPS Album/Completely Different Name.flac": "RED Album/Original Title.flac",
			"OPS Album/exact.cue":                      "RED Album/exact.cue",
		}
		if len(pairs) != len(want) {
			t.Fatalf("got %d pairs (%+v), want %d", len(pairs), pairs, len(want))
		}
		for _, p := range pairs {
			if want[p.TargetPath] != p.LocalPath {
				t.Fatalf("pair %s -> %s, want %s", p.TargetPath, p.LocalPath, want[p.TargetPath])
			}
		}
		if _, err := PairMusicFiles([]FileEntry{{Path: "01.flac", Size: 0}}, []FileEntry{{Path: "01.flac", Size: 0}}); err == nil {
			t.Fatal("expected error for zero-byte audio track")
		}
		moreSidecars := []FileEntry{
			{Path: "01.flac", Size: 1000},
			{Path: "a.cue", Size: 100},
			{Path: "b.log", Size: 200},
		}
		if got, err := PairMusicFiles(moreSidecars, moreSidecars); err != nil || len(got) != 3 {
			t.Fatalf("moreSidecars: got=%d err=%v", len(got), err)
		}
		if got := normalizeMusicBasename("01.flac", true); got != "01.flac" {
			t.Fatalf("normalizeMusicBasename(01.flac) = %q, want 01.flac", got)
		}
		if got := normalizeMusicBasename("01 - !!!.flac", true); got != "01.flac" {
			t.Fatalf("normalizeMusicBasename(01 - !!!.flac) = %q, want 01.flac", got)
		}
	})
}
