// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"context"
	"fmt"
	"testing"

	"github.com/autobrr/qui/internal/fsops"
)

type emptyReadDirBackend struct {
	*folderOnlyBackend
}

func (b *emptyReadDirBackend) ReadDir(_ context.Context, _ string) ([]fsops.DirEntry, error) {
	return nil, nil
}

func BenchmarkPruneNestedScanRoots2000(b *testing.B) {
	roots := make([]string, 2000)
	for i := range roots {
		roots[i] = fmt.Sprintf("/data/Media/TV/Show %04d", i)
	}
	backend := newFolderOnlyBackend(fsops.SlashPaths, false)
	ctx := b.Context()
	b.ReportAllocs()
	for b.Loop() {
		got := pruneNestedScanRoots(ctx, roots, backend)
		if len(got) != len(roots) {
			b.Fatalf("len(got) = %d, want %d", len(got), len(roots))
		}
	}
}

func BenchmarkPruneNestedScanRoots2000Nested(b *testing.B) {
	roots := make([]string, 0, 2000)
	for i := range 1000 {
		roots = append(roots, fmt.Sprintf("/data/Media/TV/Show %04d", i))
		roots = append(roots, fmt.Sprintf("/data/Media/TV/Show %04d/Season 01", i))
	}
	backend := newFolderOnlyBackend(fsops.SlashPaths, false)
	ctx := b.Context()
	b.ReportAllocs()
	for b.Loop() {
		got := pruneNestedScanRoots(ctx, roots, backend)
		if len(got) != 1000 {
			b.Fatalf("len(got) = %d, want 1000", len(got))
		}
	}
}

func BenchmarkDedupeCaseVariantRootAliases2000(b *testing.B) {
	roots := make([]string, 2000)
	for i := range roots {
		roots[i] = fmt.Sprintf("/data/Media/TV/Show %04d", i)
	}
	backend := newFolderOnlyBackend(fsops.SlashPaths, true)
	ctx := b.Context()
	b.ReportAllocs()
	for b.Loop() {
		kept, _ := dedupeCaseVariantRootAliases(ctx, roots, backend, nil)
		if len(kept) != len(roots) {
			b.Fatalf("len(kept) = %d, want %d", len(kept), len(roots))
		}
	}
}

func BenchmarkAbandonedDirCandidates2000(b *testing.B) {
	roots := make([]string, 2000)
	for i := range roots {
		roots[i] = fmt.Sprintf("/data/Media/TV/Show %04d", i)
	}
	dirs := make([]AbandonedDir, 500)
	for i := range dirs {
		dirs[i] = AbandonedDir{Path: fmt.Sprintf("/data/Media/TV/Show %04d/Empty %04d", i, i)}
	}
	backend := &emptyReadDirBackend{folderOnlyBackend: newFolderOnlyBackend(fsops.SlashPaths, false)}
	protected, err := newProtectedPaths(fsops.SlashPaths, nil, NewTorrentFileMap(fsops.SlashPaths))
	if err != nil {
		b.Fatal(err)
	}
	ctx := b.Context()
	b.ReportAllocs()
	for b.Loop() {
		got := abandonedDirCandidates(ctx, dirs, nil, roots, nil, protected, 0, backend)
		if len(got) != len(dirs) {
			b.Fatalf("len(got) = %d, want %d", len(got), len(dirs))
		}
	}
}

func BenchmarkFindScanRootBatch2000(b *testing.B) {
	roots := make([]string, 2000)
	for i := range roots {
		roots[i] = fmt.Sprintf("/data/Media/TV/Show %04d", i)
	}
	files := make([]string, 500)
	for i := range files {
		files[i] = fmt.Sprintf("/data/Media/TV/Show %04d/Season 01/ep01.mkv", i*3)
	}
	b.ReportAllocs()
	for b.Loop() {
		matcher := newScanRootMatcher(fsops.SlashPaths, roots)
		for _, f := range files {
			if matcher.find(f) == "" {
				b.Fatal("expected matching scan root")
			}
		}
	}
}
