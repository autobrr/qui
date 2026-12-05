// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package dirscan

import (
	"cmp"
	"slices"
	"strings"
	"testing"

	"github.com/autobrr/go-torrent/metainfo"

	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/pkg/pathutil"
)

func plainTorrentPathComponent(component string) bool {
	return component != "." && component != ".." && !strings.Contains(component, "/") && pathutil.TorrentPathName(component) == component
}

func FuzzTorrentParsersKeepEveryEmptyPathComponent(f *testing.F) {
	f.Add("root", "/file")
	f.Add("root", "dir//file")
	f.Add("root", "dir/")
	f.Add("root", "dir///file\nother.mkv")
	f.Add("_", "/file")
	f.Add("Night.Shift.S01", "Night.Shift.S01E01.mkv\nSubs//en.srt\n")
	f.Add("Pack", "part.r00\n.pad/162144\npart.r01")
	f.Add("/", "0")
	f.Fuzz(func(t *testing.T, root, paths string) {
		if root == "" || !plainTorrentPathComponent(root) {
			return
		}
		var files []metainfo.FileInfo
		for line := range strings.SplitSeq(paths, "\n") {
			if len(files) == 8 {
				break
			}
			components := strings.Split(line, "/")
			for _, component := range components {
				if component != "" && !plainTorrentPathComponent(component) {
					return
				}
			}
			files = append(files, metainfo.FileInfo{Path: components, Length: int64(len(files) + 1)})
		}
		torrent := buildTorrentBytes(t, &metainfo.Info{Name: root, PieceLength: 262144, Files: files})

		parsed, err := ParseTorrentBytes(torrent)
		if err != nil {
			t.Fatalf("ParseTorrentBytes(root %q, paths %q): %v", root, paths, err)
		}
		metadata, err := crossseed.ParseTorrentMetadataWithInfo(torrent)
		if err != nil {
			t.Fatalf("ParseTorrentMetadataWithInfo(root %q, paths %q): %v", root, paths, err)
		}
		if len(parsed.Files) != len(files) || len(metadata.Files) != len(files) {
			t.Fatalf("%d files in, dirscan gives %d and crossseed %d", len(files), len(parsed.Files), len(metadata.Files))
		}
		for i, file := range files {
			want := make([]string, 0, len(file.Path)+1)
			want = append(want, root)
			for _, component := range file.Path {
				want = append(want, cmp.Or(component, "_"))
			}
			if got := strings.Split(parsed.Files[i].Path, "/"); !slices.Equal(got, want) {
				t.Fatalf("dirscan path of %q under %q = %q, want %q", file.Path, root, parsed.Files[i].Path, strings.Join(want, "/"))
			}
			if metadata.Files[i].Name != parsed.Files[i].Path {
				t.Fatalf("crossseed path %q, dirscan path %q", metadata.Files[i].Name, parsed.Files[i].Path)
			}
		}
	})
}
