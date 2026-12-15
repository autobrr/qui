// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/testutil"
)

type countingLstatBackend struct {
	fsops.Backend
	lstatCalls int
}

func (b *countingLstatBackend) Lstat(ctx context.Context, path string) (*fsops.LstatInfo, error) {
	b.lstatCalls++
	return b.Backend.Lstat(ctx, path)
}

func TestDedupeCaseVariantRootAliases_SkipsLstatWithoutCollisions(t *testing.T) {
	t.Parallel()

	backend := &countingLstatBackend{Backend: newFolderOnlyBackend(fsops.SlashPaths, true)}
	roots := []string{"/data/a", "/data/b", "/data/c", "/data/a/"}

	kept, merged := dedupeCaseVariantRootAliases(t.Context(), roots, backend, nil)
	require.Equal(t, []string{"/data/a", "/data/b", "/data/c"}, kept)
	require.Empty(t, merged)
	require.Zero(t, backend.lstatCalls)
}

func TestPruneNestedScanRoots_SkipsLstatForDisjointRootsAndCachesParents(t *testing.T) {
	t.Parallel()

	disjoint := &countingLstatBackend{Backend: newFolderOnlyBackend(fsops.SlashPaths, false)}
	got := pruneNestedScanRoots(t.Context(), []string{"/data/a", "/data/b", "/data/c"}, disjoint)
	require.Equal(t, []string{"/data/a", "/data/b", "/data/c"}, got)
	require.Zero(t, disjoint.lstatCalls)

	nested := &countingLstatBackend{Backend: newFolderOnlyBackend(fsops.SlashPaths, false)}
	got = pruneNestedScanRoots(t.Context(), []string{"/data", "/data/a", "/data/b", "/data/a/x"}, nested)
	require.Equal(t, []string{"/data"}, got)
	require.Equal(t, 4, nested.lstatCalls, "each unique path along a nested chain should be Lstat'd once")
}

func TestSafeDeleteTarget_SingleLstatForRegularFile(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	target := filepath.Join(root, "orphan.mkv")
	require.NoError(t, os.WriteFile(target, []byte("orphan"), 0o600))

	backend := &countingLstatBackend{Backend: local.NewBackend()}
	protected := newTestProtected(t, fsops.HostPaths, nil, NewTorrentFileMap(fsops.HostPaths))

	disp, err := safeDeleteTarget(t.Context(), root, target, protected, backend)
	require.NoError(t, err)
	require.Equal(t, deleteDispositionDeleted, disp)
	require.Equal(t, 1, backend.lstatCalls)
	_, statErr := os.Stat(target)
	require.ErrorIs(t, statErr, os.ErrNotExist)
}

func TestScanRootMatcher_MatchesLongestPrefixAndOrder(t *testing.T) {
	t.Parallel()

	roots := []string{
		"/",
		"/data",
		"/data/movies",
		"/data/movies/",
		`\\server\share`,
		`\\server\share\library`,
	}
	slashMatcher := newScanRootMatcher(fsops.SlashPaths, roots[:4])
	require.Equal(t, "/data/movies/", slashMatcher.find("/data/movies/film.mkv"))
	require.Equal(t, "/data", slashMatcher.find("/data/tv/ep.mkv"))
	require.Equal(t, "/data/movies/", slashMatcher.find("/data/movies"), "an exact match beats a shorter root listed first")
	require.Equal(t, "/", slashMatcher.find("/"))
	require.Empty(t, slashMatcher.find("/other/file.mkv"))

	winMatcher := newScanRootMatcher(fsops.WindowsPaths, roots[4:])
	require.Equal(t, `\\server\share\library`, winMatcher.find(`\\server\share\library\a.mkv`))
	require.Empty(t, winMatcher.find(`\\server\share\a.mkv`))

	caseVariants := newScanRootMatcher(fsops.WindowsPaths, []string{`C:\Data`, `c:\data`})
	require.Equal(t, `C:\Data`, caseVariants.find(`c:\DATA`), "the first of two equally long roots wins an exact match")
	require.Equal(t, `C:\Data`, caseVariants.find(`c:\data\a.mkv`), "the first of two equally long roots wins as an ancestor")

	ties := []string{"/data/a///", "/data/a/bb"}
	tieMatcher := newScanRootMatcher(fsops.SlashPaths, ties)
	require.Equal(t, "/data/a///", tieMatcher.find("/data/a/bb/file.mkv"))
	require.True(t, slices.Equal([]string{"/data/a///"}, []string{findScanRoot(fsops.SlashPaths, "/data/a/bb/file.mkv", ties)}))
}

func TestPruneNestedScanRoots_KeepsANestedRootThatIsASymlink(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	outside := mkdirs(t, t.TempDir(), "downloads")
	link := filepath.Join(root, "link")
	testutil.SymlinkOrSkip(t, outside, link)

	roots := []string{root, link}
	require.Equal(t, roots, pruneNestedScanRoots(t.Context(), roots, newTestBackend()))
}
