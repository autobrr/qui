// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package gazellemusic

import (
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
			fileList: "CD1/01 - Caf&#233; &amp; Bar.flac{{{1000}}}|||CD2/01 - O&#039;Clock.flac{{{2000}}}|||cover.jpg{{{500}}}",
			declared: 3500,
			want: []FileEntry{
				{Path: "Artist & Band - Café (2020) [FLAC]/CD1/01 - Café & Bar.flac", Size: 1000},
				{Path: "Artist & Band - Café (2020) [FLAC]/CD2/01 - O'Clock.flac", Size: 2000},
				{Path: "Artist & Band - Café (2020) [FLAC]/cover.jpg", Size: 500},
			},
		},
		{
			name:     "single file torrent with empty filePath",
			filePath: "",
			fileList: "01 - Continuous Mix.flac{{{5000}}}",
			declared: 5000,
			want: []FileEntry{
				{Path: "01 - Continuous Mix.flac", Size: 5000},
			},
		},
		{
			name:     "empty fileList rejected",
			filePath: "Album",
			fileList: "",
			declared: 1000,
			wantErr:  true,
		},
		{
			name:     "malformed entry without size delimiters rejected",
			filePath: "Album",
			fileList: "01 - Track.flac",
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
			name:     "traversal in filePath rejected",
			filePath: "../Album",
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
}

func TestPairMusicFiles(t *testing.T) {
	t.Parallel()

	t.Run("all 21 canonical audio extensions require 1:1 parity", func(t *testing.T) {
		t.Parallel()
		exts := []string{
			".flac", ".mp3", ".m4a", ".m4b", ".aac", ".ac3", ".dts",
			".ogg", ".opus", ".wav", ".aiff", ".dsf", ".dff", ".dsd",
			".wma", ".ape", ".alac", ".wv", ".mka", ".tta", ".aob",
		}
		for _, ext := range exts {
			if !IsAudioExtension(ext) {
				t.Fatalf("expected %s to be recognized as audio", ext)
			}
			target := []FileEntry{
				{Path: "Target/01 - Track" + ext, Size: 5000},
				{Path: "Target/album.log", Size: 200},
			}
			local := []FileEntry{
				{Path: "Local/01 - Track" + ext, Size: 5000},
			}
			pairs, err := PairMusicFiles(target, local)
			if err != nil {
				t.Fatalf("%s: PairMusicFiles: %v", ext, err)
			}
			if len(pairs) != 1 || pairs[0].TargetPath != target[0].Path || pairs[0].LocalPath != local[0].Path {
				t.Fatalf("%s: unexpected pairs %+v", ext, pairs)
			}
			extraAudio := append(slices.Clone(target), FileEntry{Path: "Target/02 - Bonus" + ext, Size: 4000})
			if _, err := PairMusicFiles(extraAudio, local); err == nil {
				t.Fatalf("%s: expected bonus audio track to be rejected", ext)
			}
		}
	})

	t.Run("tie-breaks equal-size tracks across subfolders, track prefixes, punctuation, and zero-width spaces while pairing exact sidecars", func(t *testing.T) {
		t.Parallel()
		target := []FileEntry{
			{Path: "OPS Album/cd1/01. Still Water!.flac", Size: 1000},
			{Path: "OPS Album/cd2/01. Still Water!.flac", Size: 1000},
			{Path: "OPS Album/Quiet Sky.flac", Size: 2000},
			{Path: "OPS Album/Morning Light.flac", Size: 2000},
			{Path: "OPS Album/cover.jpg", Size: 1500},
			{Path: "OPS Album/exact.cue", Size: 300},
			{Path: "OPS Album/album.log", Size: 400},
		}
		local := []FileEntry{
			{Path: "RED Album/CD1/01 - Still\u200B Water.flac", Size: 1000},
			{Path: "RED Album/CD2/01 - Still\u200B Water.flac", Size: 1000},
			{Path: "RED Album/03 - Quiet Sky.flac", Size: 2000},
			{Path: "RED Album/04 - Morning Light.flac", Size: 2000},
			{Path: "RED Album/cover.jpg", Size: 500},
			{Path: "RED Album/exact.cue", Size: 300},
			{Path: "RED Album/spare-booklet.pdf", Size: 50_000_000},
		}
		pairs, err := PairMusicFiles(target, local)
		if err != nil {
			t.Fatalf("PairMusicFiles: %v", err)
		}
		want := map[string]string{
			"OPS Album/cd1/01. Still Water!.flac": "RED Album/CD1/01 - Still\u200B Water.flac",
			"OPS Album/cd2/01. Still Water!.flac": "RED Album/CD2/01 - Still\u200B Water.flac",
			"OPS Album/Quiet Sky.flac":            "RED Album/03 - Quiet Sky.flac",
			"OPS Album/Morning Light.flac":        "RED Album/04 - Morning Light.flac",
			"OPS Album/exact.cue":                 "RED Album/exact.cue",
		}
		if len(pairs) != len(want) {
			t.Fatalf("got %d pairs (%+v), want %d", len(pairs), pairs, len(want))
		}
		for _, p := range pairs {
			if want[p.TargetPath] != p.LocalPath {
				t.Fatalf("pair %s -> %s, want %s", p.TargetPath, p.LocalPath, want[p.TargetPath])
			}
		}
	})
}
