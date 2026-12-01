// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"fmt"
	"path"
	"slices"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/pkg/stringutils"
)

func fuzzFileSizes(raw []byte, limit int) []int64 {
	sizes := make([]int64, 0, limit)
	for _, b := range raw[:min(len(raw), limit)] {
		sizes = append(sizes, int64(b%8)*1000+1)
	}
	return sizes
}

func FuzzExtraSourceFilesNeverFlipTheSizeCheck(f *testing.F) {
	f.Add([]byte{3}, uint32(0), []byte{9})
	f.Add([]byte{1, 2}, uint32(5<<20), []byte{200, 7})
	f.Add([]byte{0, 0, 0}, uint32(1), []byte{255, 255, 255, 255})
	f.Add([]byte{5}, uint32(0), []byte{})
	f.Fuzz(func(t *testing.T, candidateRaw []byte, big uint32, extraRaw []byte) {
		if len(candidateRaw) == 0 {
			return
		}
		var candidate qbt.TorrentFiles
		for i, b := range candidateRaw[:min(len(candidateRaw), 6)] {
			size := int64(b)*4096 + 1
			if i == 0 {
				size = 1<<20 + int64(big)
			}
			candidate = append(candidate, qbt.TorrentFile{Name: fmt.Sprintf("Harbor.Lights.S01/Harbor.Lights.S01E%02d.mkv", i+1), Size: size})
		}
		source := slices.Clone(candidate)
		for j, b := range extraRaw[:min(len(extraRaw), 4)] {
			source = append(source, qbt.TorrentFile{Name: fmt.Sprintf("Harbor.Lights.S01/Harbor.Lights.Commentary.Part%d.mkv", j+1), Size: int64(b) << 16})
		}
		slices.Reverse(source)
		if mismatch, files := hasContentFileSizeMismatch(source, candidate, stringutils.DefaultNormalizer); mismatch {
			t.Fatalf("source %v holds candidate %v plus extras, yet the size check reports %+v", source, candidate, files)
		}
	})
}

func FuzzSourceSizesMissingFromTheCandidateMeanExtraSourceFiles(f *testing.F) {
	f.Add([]byte{1, 2}, []byte{1, 3})
	f.Add([]byte{1}, []byte{2, 3, 4})
	f.Add([]byte{1, 1}, []byte{1, 2})
	f.Add([]byte{1, 2, 3}, []byte{1, 2})
	f.Add([]byte{4, 5}, []byte{5, 4})
	f.Fuzz(func(t *testing.T, sourceRaw, candidateRaw []byte) {
		sourceSizes, candidateSizes := fuzzFileSizes(sourceRaw, 6), fuzzFileSizes(candidateRaw, 6)
		source := make(qbt.TorrentFiles, 0, len(sourceSizes))
		candidate := make(qbt.TorrentFiles, 0, len(candidateSizes))
		for i, size := range sourceSizes {
			source = append(source, qbt.TorrentFile{Name: fmt.Sprintf("Pack/source%d.mkv", i), Size: size})
		}
		for i, size := range candidateSizes {
			candidate = append(candidate, qbt.TorrentFile{Name: fmt.Sprintf("Pack/candidate%d.mkv", i), Size: size})
		}
		remaining := slices.Clone(candidateSizes)
		contained := true
		for _, size := range sourceSizes {
			i := slices.Index(remaining, size)
			if i < 0 {
				contained = false
				break
			}
			remaining = slices.Delete(remaining, i, i+1)
		}
		if !contained && !hasExtraSourceFiles(source, candidate) {
			t.Fatalf("source sizes %v are not all in candidate sizes %v, yet hasExtraSourceFiles is false", sourceSizes, candidateSizes)
		}
	})
}

func renameLayoutFiles(root string, picks []byte) qbt.TorrentFiles {
	names := []string{"Harbor.Lights.S01E01.mkv", "Harbor.Lights.S01E02.mkv", "harbor.lights.s01e01.mkv", "Subs/Harbor.Lights.S01E01.mkv", "Harbor Lights S01E01.mkv"}
	files := make(qbt.TorrentFiles, 0, min(len(picks), 4))
	for _, b := range picks[:min(len(picks), 4)] {
		name := names[int(b)%len(names)]
		if root != "" {
			name = root + "/" + name
		}
		files = append(files, qbt.TorrentFile{Name: name, Size: int64(b>>4)%3*1000 + 1})
	}
	return files
}

func FuzzNeedsRenameAlignmentSeesEveryRename(f *testing.F) {
	f.Add(uint8(1), []byte{0}, uint8(1), []byte{0})
	f.Add(uint8(1), []byte{0x00, 0x11}, uint8(1), []byte{0x02, 0x11})
	f.Add(uint8(1), []byte{0x00}, uint8(1), []byte{0x03})
	f.Add(uint8(0), []byte{0x00}, uint8(1), []byte{0x00})
	f.Add(uint8(0), []byte{0x00}, uint8(2), []byte{0x00})
	f.Add(uint8(0), []byte{0x00, 0x11}, uint8(0), []byte{0x04, 0x11})
	f.Add(uint8(2), []byte{0x01}, uint8(0), []byte{0x01})
	f.Fuzz(func(t *testing.T, sourceRootPick uint8, sourcePicks []byte, candidateRootPick uint8, candidatePicks []byte) {
		roots := []string{"", "Harbor.Lights.S01E01", "Harbor.Lights.S01.1080p"}
		source := renameLayoutFiles(roots[int(sourceRootPick)%len(roots)], sourcePicks)
		candidate := renameLayoutFiles(roots[int(candidateRootPick)%len(roots)], candidatePicks)
		if len(source) == 0 || len(candidate) == 0 {
			return
		}
		sourceRoot, candidateRoot := detectCommonRoot(source), detectCommonRoot(candidate)
		got := needsRenameAlignment("Harbor.Lights", "Harbor.Lights", source, candidate)

		if sourceRoot == "" && candidateRoot != "" && len(source) == 1 {
			base := path.Base(source[0].Name)
			if stem := strings.TrimSuffix(base, path.Ext(base)); stem != candidateRoot && !got {
				t.Fatalf("bare file %q lands in folder %q, not %q, yet needsRenameAlignment is false", source[0].Name, stem, candidateRoot)
			}
		}
		if (sourceRoot == "") != (candidateRoot == "") {
			return
		}
		plan, _ := buildFileRenamePlan(source, candidate)
		for _, rename := range plan {
			if rename.oldPath != rename.newPath && !got {
				t.Fatalf("plan renames %q to %q, yet needsRenameAlignment(%v, %v) is false", rename.oldPath, rename.newPath, source, candidate)
			}
		}
	})
}
