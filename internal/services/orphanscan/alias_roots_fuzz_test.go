// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/pkg/hardlink"
)

var (
	aliasTreeRoots = []string{"a", "b", "c"}
	aliasTreeFiles = []string{
		"a/Movie/m.mkv",
		"a/Movie/m.nfo",
		"a/loose.mkv",
		"a/Show/e1.mkv",
		"b/Movie/m.mkv",
		"b/Movie/m.nfo",
		"b/loose.mkv",
		"b/Copy/m.mkv",
		"c/Movie/BDMV/STREAM/00000.m2ts",
		"c/Movie/BDMV/index.bdmv",
		"c/x.mkv",
		"c/Show/e1.mkv",
	}
	rootOrders = [][]int{{0, 1, 2}, {0, 2, 1}, {1, 0, 2}, {1, 2, 0}, {2, 0, 1}, {2, 1, 0}}
)

func FuzzAliasOrphansIgnoreRootAndWalkOrder(f *testing.F) {
	f.Add(uint16(0b10001), uint16(0b1), []byte{1, 0, 0, 0, 1}, uint64(1))
	f.Add(uint16(0b10001), uint16(0b10000), []byte{1, 0, 0, 0, 1}, uint64(2))
	f.Add(uint16(0b100000001), uint16(0b1), []byte{1, 0, 0, 0, 0, 0, 0, 0, 1}, uint64(3))
	f.Add(uint16(0b1100000100), uint16(0b100), []byte{0, 0, 2, 0, 0, 0, 0, 0, 2, 0}, uint64(4))
	f.Add(uint16(0b10011001), uint16(0b10000000), []byte{1, 0, 0, 1, 1, 0, 0, 1}, uint64(5))
	f.Add(uint16(0b110001), uint16(0), []byte{1, 0, 0, 0, 1, 1}, uint64(6))
	f.Add(uint16(0b100001001000), uint16(0b1000), []byte{0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 3}, uint64(7))
	f.Add(uint16(0xfff), uint16(0b100000000010), []byte{1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3, 0}, uint64(8))
	f.Fuzz(func(t *testing.T, present, inUse uint16, groups []byte, order uint64) {
		parent := t.TempDir()
		tfm := NewTorrentFileMap(fsops.HostPaths)
		ids := map[string]hardlink.FileID{}
		groupOf := map[string]byte{}
		usedGroups := map[byte]bool{}
		var files []string
		for i, rel := range aliasTreeFiles {
			if present&(1<<i) == 0 {
				continue
			}
			p := filepath.Join(parent, filepath.FromSlash(rel))
			writeOldFile(t, p)
			files = append(files, rel)
			var group byte
			if i < len(groups) {
				group = groups[i] % 4
			}
			groupOf[rel] = group
			ino := uint64(100 + i)
			if group != 0 {
				ino = uint64(group)
			}
			ids[p] = hardlink.UnixFileID(1, ino)
			if inUse&(1<<i) != 0 {
				tfm.Add(fsops.NormalizePath(fsops.HostPaths, p))
				if group != 0 {
					usedGroups[group] = true
				}
			}
		}
		if len(files) == 0 {
			t.Skip()
		}
		roots := make([]string, len(aliasTreeRoots))
		for i, r := range aliasTreeRoots {
			roots[i] = filepath.Join(parent, r)
			if err := os.MkdirAll(roots[i], 0o755); err != nil {
				t.Fatal(err)
			}
		}

		scan := func(rootOrder []int, backend fsops.Backend) []string {
			protected := newTestProtected(t, fsops.HostPaths, nil, tfm)
			protected.setScanRoots(roots)
			keys := newFileKeys()
			var all []OrphanFile
			for _, i := range rootOrder {
				orphans, _, err := walkForScope(t.Context(), roots[i], protected, 0, backend, nil, false, keys)
				if err != nil {
					t.Fatal(err)
				}
				all = append(all, orphans...)
			}
			listed := dropAliasOrphans(t.Context(), backend, nil, dedupeOrphans(fsops.HostPaths, all), keys)
			out := make([]string, 0, len(listed))
			for _, o := range listed {
				out = append(out, relSlash(t, parent, o.Path))
			}
			slices.Sort(out)
			return out
		}

		want := scan(rootOrders[0], &aliasWalkBackend{Backend: newTestBackend(), ids: ids})
		for _, rootOrder := range rootOrders {
			for name, reorder := range map[string]func([]fsops.WalkEntry) []fsops.WalkEntry{
				"lexical":  slices.Clone[[]fsops.WalkEntry],
				"shuffled": randomParentFirst(order),
			} {
				backend := &reorderWalkBackend{Backend: &aliasWalkBackend{Backend: newTestBackend(), ids: ids}, reorder: reorder}
				if got := scan(rootOrder, backend); !slices.Equal(got, want) {
					t.Fatalf("roots in the order %v with a %s walk list %q, roots in the order a, b, c list %q", rootOrder, name, got, want)
				}
			}
		}

		protected := newTestProtected(t, fsops.HostPaths, nil, tfm)
		for _, unit := range want {
			for _, rel := range files {
				if !underOrSame(rel, unit) {
					continue
				}
				if protected.torrentFile(fsops.NormalizePath(fsops.HostPaths, filepath.Join(parent, filepath.FromSlash(rel)))) {
					t.Fatalf("the listed unit %q holds the in-use file %q", unit, rel)
				}
				if g := groupOf[rel]; g != 0 && usedGroups[g] {
					t.Fatalf("the listed unit %q holds %q, the same file as an in-use file (listed %q)", unit, rel, want)
				}
			}
		}
	})
}
