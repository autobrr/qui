// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"path"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/autobrr/qui/internal/fsops"
)

var (
	discTreeFiles = []string{
		"Movie/BDMV/index.bdmv",
		"Movie/BDMV/STREAM/00000.m2ts",
		"Movie/BDMV/STREAM/00001.m2ts",
		"Movie/BDMV/CLIPINF/00000.clpi",
		"Movie/extra/sample.mkv",
		"Movie/info.nfo",
		"Movie/Disc2/VIDEO_TS/VTS_01_1.VOB",
		"Movie/Disc2/info.nfo",
		"Show/Season 1/e01.mkv",
		"Show/Season 1/e02.mkv",
		"Show/BDMV/STREAM/00000.m2ts",
		"Dvd/VIDEO_TS/VIDEO_TS.IFO",
		"Dvd/VIDEO_TS/VTS_01_1.VOB",
		"Dvd/Extras/x.mkv",
		"BDMV/STREAM/00000.m2ts",
		"BDMV/index.bdmv",
		"loose.mkv",
		"Pack/Movie/BDMV/STREAM/00000.m2ts",
		"Pack/Movie/BDMV/index.bdmv",
		"Pack/Movie/extra.nfo",
		"Pack/readme.txt",
		"Pack/Other/BDMV/AUX/a.bin",
		"Pack/Other/BDMV/AUX.d/b.bin",
		"Pack/Other/extra.nfo",
	}
	discTreeScanRoots = []string{"Movie", "Movie/BDMV", "Show", "Pack", "Pack/Movie", "Dvd/VIDEO_TS", "BDMV", "Movie/Disc2"}
)

func pickedRelPaths(all []string, mask uint32) []string {
	var picked []string
	for i, rel := range all {
		if mask&(1<<i) != 0 {
			picked = append(picked, rel)
		}
	}
	return picked
}

func underOrSame(path, dir string) bool {
	return path == dir || strings.HasPrefix(path, dir+"/")
}

func discMarkerDir(rel string) (string, bool) {
	segments := strings.Split(rel, "/")
	for i, seg := range segments[:len(segments)-1] {
		if strings.EqualFold(seg, "BDMV") || strings.EqualFold(seg, "VIDEO_TS") {
			return strings.Join(segments[:i+1], "/"), true
		}
	}
	return "", false
}

func FuzzWalkScanRootDiscUnitsHoldTheirFilesInAnyWalkOrder(f *testing.F) {
	f.Add(uint32(0b11), uint32(0b10), uint8(0), uint64(1))
	f.Add(uint32(0b110110), uint32(0b100), uint8(0), uint64(2))
	f.Add(uint32(0b111111), uint32(0b10), uint8(0), uint64(3))
	f.Add(uint32(0b11), uint32(0), uint8(0b1), uint64(4))
	f.Add(uint32(0b100011), uint32(0), uint8(0b1), uint64(5))
	f.Add(uint32(0b11)<<17|1<<19|1<<20, uint32(0), uint8(0b10000), uint64(6))
	f.Add(uint32(0b111)<<11, uint32(1)<<12, uint8(0b100000), uint64(7))
	f.Add(uint32(0b111)<<21, uint32(1)<<21, uint8(0), uint64(8))
	f.Add(uint32(0b11)<<14|1<<16, uint32(1)<<14, uint8(0b1000000), uint64(9))
	f.Add(uint32(0b11)<<6|1<<5|1<<1, uint32(0), uint8(0b10000000), uint64(10))
	f.Add(^uint32(0), uint32(0b1000100100010010), uint8(0), uint64(11))
	f.Fuzz(func(t *testing.T, present, inUse uint32, nested uint8, order uint64) {
		files := pickedRelPaths(discTreeFiles, present)
		if len(files) == 0 {
			t.Skip()
		}
		root := t.TempDir()
		tfm := NewTorrentFileMap(fsops.HostPaths)
		var used []string
		for i, rel := range discTreeFiles {
			if present&(1<<i) == 0 {
				continue
			}
			p := filepath.Join(root, filepath.FromSlash(rel))
			writeOldFile(t, p)
			if inUse&(1<<i) != 0 {
				tfm.Add(fsops.NormalizePath(fsops.HostPaths, p))
				used = append(used, rel)
			}
		}
		nestedRoots := pickedRelPaths(discTreeScanRoots, uint32(nested))
		scanRoots := make([]string, 0, 1+len(nestedRoots))
		scanRoots = append(scanRoots, root)
		for _, rel := range nestedRoots {
			scanRoots = append(scanRoots, filepath.Join(root, filepath.FromSlash(rel)))
		}

		scan := func(backend fsops.Backend) (units, dirs []string) {
			protected := newTestProtected(t, fsops.HostPaths, nil, tfm)
			protected.setScanRoots(scanRoots)
			orphans, abandoned, err := walkScanRootCollectingDirs(t.Context(), root, protected, 0, backend, nil)
			if err != nil {
				t.Fatal(err)
			}
			for _, o := range orphans {
				units = append(units, relSlash(t, root, o.Path))
			}
			for _, d := range abandoned {
				dirs = append(dirs, relSlash(t, root, d.Path))
			}
			slices.Sort(units)
			slices.Sort(dirs)
			return units, dirs
		}

		units, dirs := scan(newTestBackend())
		for name, reorder := range map[string]func([]fsops.WalkEntry) []fsops.WalkEntry{
			"reversed": reverseSiblings,
			"shuffled": randomParentFirst(order),
		} {
			gotUnits, gotDirs := scan(&reorderWalkBackend{Backend: newTestBackend(), reorder: reorder})
			if !slices.Equal(gotUnits, units) || !slices.Equal(gotDirs, dirs) {
				t.Fatalf("%s walk lists %q and the folders %q, the lexical walk %q and %q", name, gotUnits, gotDirs, units, dirs)
			}
		}

		for _, unit := range units {
			for _, rel := range used {
				if underOrSame(rel, unit) {
					t.Fatalf("the listed unit %q holds the in-use file %q (listed %q)", unit, rel, units)
				}
			}
			for _, rel := range nestedRoots {
				if underOrSame(strings.ToLower(rel), strings.ToLower(unit)) {
					t.Fatalf("the listed unit %q holds the scan root %q (listed %q)", unit, rel, units)
				}
			}
			for _, other := range units {
				if other != unit && underOrSame(other, unit) {
					t.Fatalf("the listed unit %q holds the listed unit %q", unit, other)
				}
			}
		}
		for _, rel := range files {
			if slices.Contains(used, rel) || slices.ContainsFunc(units, func(u string) bool { return underOrSame(rel, u) }) {
				continue
			}
			marker, inDisc := discMarkerDir(rel)
			discDir := path.Dir(marker)
			if discDir == "." {
				discDir = marker
			}
			if inDisc && slices.ContainsFunc(used, func(u string) bool { return underOrSame(u, discDir) }) {
				continue
			}
			t.Fatalf("the orphan %q is in no listed unit (listed %q, in use %q, scan roots %q)", rel, units, used, nestedRoots)
		}
	})
}
