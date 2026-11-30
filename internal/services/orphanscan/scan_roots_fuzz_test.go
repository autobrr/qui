// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"context"
	"errors"
	"io/fs"
	"slices"
	"strings"
	"testing"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/pkg/hardlink"
)

type folderOnlyBackend struct {
	fsops.Backend
	d      fsops.PathDialect
	folded bool
	inodes map[string]uint64
}

func newFolderOnlyBackend(d fsops.PathDialect, folded bool) *folderOnlyBackend {
	return &folderOnlyBackend{d: d, folded: folded, inodes: map[string]uint64{}}
}

func (b *folderOnlyBackend) Paths() fsops.PathDialect { return b.d }

func (b *folderOnlyBackend) Lstat(_ context.Context, path string) (*fsops.LstatInfo, error) {
	info := &fsops.LstatInfo{Path: path, IsDir: true, Mode: fs.ModeDir}
	if !b.folded {
		info.FileIDErr = errors.ErrUnsupported
		return info, nil
	}
	key := fsops.NormalizePath(b.d, path)
	ino, ok := b.inodes[key]
	if !ok {
		ino = uint64(len(b.inodes) + 1)
		b.inodes[key] = ino
	}
	info.FileID, info.Nlinks = hardlink.UnixFileID(1, ino), 1
	return info, nil
}

func splitRoots(d fsops.PathDialect, list string) []string {
	var roots []string
	for root := range strings.SplitSeq(list, "|") {
		clean := d.Clean(root)
		if (holdsChildren(d, clean) || isShareRoot(d, clean)) && len(roots) < 8 {
			roots = append(roots, root)
		}
	}
	return roots
}

func isShareRoot(d fsops.PathDialect, p string) bool {
	unc, isUNC := strings.CutPrefix(p, `\\`)
	host, share, ok := strings.Cut(unc, `\`)
	return isUNC && ok && host != "" && share != "" && !strings.Contains(share, `\`) && d.Dir(p) == p
}

func isSubsequence(sub, of []string) bool {
	i := 0
	for _, s := range of {
		if i < len(sub) && sub[i] == s {
			i++
		}
	}
	return i == len(sub)
}

func FuzzPruneNestedScanRootsKeepsOnlyOutermostRoots(f *testing.F) {
	for _, seed := range []string{
		`\\nas\media|\\nas\media\films`,
		`\\nas\media\films|\\nas\media`,
		`\\nas\media\|\\nas\media\films\a`,
		`\\nas\media|\\nas\music\films`,
		`C:\|C:\Films|D:\Films`,
		`C:\Films|c:\films\a|C:\Films2`,
		"/data|/data/films|/data/films/a|/data2",
		"/|/data",
		"/data/films|/data",
		"/data|/data",
		`\\|\\0`,
		`\\nas\|\\nas\0`,
		`\\a|\\a\00`,
		`\\nas\media\|\\nas\media`,
		`\\0\0|\\0\0\.`,
	} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, list string) {
		for _, dialect := range fuzzedDialects {
			d := dialect.d
			roots := splitRoots(d, list)
			kept := pruneNestedScanRoots(t.Context(), roots, newFolderOnlyBackend(d, false))
			if !isSubsequence(kept, roots) {
				t.Fatalf("%s: %q keeps %q, which is not the input in order", dialect.name, roots, kept)
			}
			for _, a := range kept {
				for _, b := range kept {
					if isPathUnderNormalized(d, d.Clean(a), d.Clean(b)) {
						t.Fatalf("%s: %q keeps %q below %q", dialect.name, roots, a, b)
					}
				}
			}
			for _, root := range roots {
				if slices.Contains(kept, root) {
					continue
				}
				if !slices.ContainsFunc(kept, func(k string) bool { return isPathUnderNormalized(d, d.Clean(root), d.Clean(k)) }) {
					t.Fatalf("%s: %q drops %q, and no kept root %q holds it", dialect.name, roots, root, kept)
				}
			}
			if d != fsops.WindowsPaths {
				continue
			}
			withSeparator := make([]string, len(roots))
			for i, root := range roots {
				withSeparator[i] = root
				if clean := d.Clean(root); strings.HasPrefix(clean, `\\`) && !strings.HasSuffix(clean, `\`) && d.Dir(clean) == clean {
					withSeparator[i] = clean + `\`
				}
			}
			folders := make([]string, len(withSeparator))
			for i, root := range withSeparator {
				folders[i] = strings.TrimRight(fsops.NormalizePath(d, root), `\/`)
			}
			if len(slices.Compact(slices.Sorted(slices.Values(folders)))) != len(folders) {
				continue
			}
			got := pruneNestedScanRoots(t.Context(), withSeparator, newFolderOnlyBackend(d, false))
			if !slices.Equal(keptIndexes(roots, kept), keptIndexes(withSeparator, got)) {
				t.Fatalf("%s: %q keeps %q, and with a separator after each share root %q keeps %q", dialect.name, roots, kept, withSeparator, got)
			}
		}
	})
}

func keptIndexes(roots, kept []string) []int {
	var out []int
	j := 0
	for i, root := range roots {
		if j < len(kept) && kept[j] == root {
			out = append(out, i)
			j++
		}
	}
	return out
}

func firstOfEach(roots []string, key func(string) string) []string {
	seen := map[string]bool{}
	var out []string
	for _, root := range roots {
		if k := key(root); !seen[k] {
			seen[k] = true
			out = append(out, root)
		}
	}
	return out
}

func FuzzDedupeCaseVariantRootsKeepsTheFirstOfEachFolder(f *testing.F) {
	for _, seed := range []string{
		"/data|/data",
		"/data|/data/|/data/./",
		"/data|/Data|/DATA",
		"/data/films|/data|/data/films",
		`C:\Films|c:\films|C:\Films\`,
		`\\nas\media|\\nas\media\|\\NAS\Media`,
		"/data",
	} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, list string) {
		for _, dialect := range fuzzedDialects {
			d := dialect.d
			roots := splitRoots(d, list)
			for _, folded := range []bool{false, true} {
				key := d.Clean
				if folded {
					key = func(p string) string { return fsops.NormalizePath(d, p) }
				}
				want := firstOfEach(roots, key)
				got := dedupeCaseVariantRoots(t.Context(), roots, newFolderOnlyBackend(d, folded), nil)
				if !slices.Equal(got, want) {
					t.Fatalf("%s (identity %t): %q keeps %q, want %q", dialect.name, folded, roots, got, want)
				}
			}
		}
	})
}
