// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"context"
	"fmt"
	"slices"
	"time"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/linktree"
)

func linkBaseDirs(d fsops.PathDialect, instance *models.Instance) []string {
	seen := make(map[string]struct{})
	var dirs []string
	for _, dir := range linktree.ParseBaseDirs(instance.HardlinkBaseDir) {
		dir = d.Clean(dir)
		if !d.IsAbs(dir) || isAbsoluteFilesystemRoot(d, dir) {
			continue
		}
		if _, dup := seen[dir]; dup {
			continue
		}
		seen[dir] = struct{}{}
		dirs = append(dirs, dir)
	}
	return dirs
}

func unreachedLinkBaseDirs(d fsops.PathDialect, baseDirs, walkRoots []string) []string {
	var unreached []string
	for _, dir := range baseDirs {
		if !slices.ContainsFunc(walkRoots, func(root string) bool { return isSameOrBelowExactly(d, dir, root) }) {
			unreached = append(unreached, dir)
		}
	}
	return unreached
}

func isSameOrBelowExactly(d fsops.PathDialect, path, base string) bool {
	path, base = d.Clean(path), d.Clean(base)
	return path == base || isPathUnderNormalized(d, path, base)
}

func linkBaseDirMetadataRoots(d fsops.PathDialect, metadataRoots, linkBaseDirs, scanRoots []string) []string {
	var roots []string
	for _, root := range metadataRoots {
		inLinkBaseDir := slices.ContainsFunc(linkBaseDirs, func(dir string) bool { return isSameOrDescendantPath(d, root, dir) })
		nearScanPath := slices.ContainsFunc(scanRoots, func(scan string) bool {
			return isSameOrDescendantPath(d, root, scan) || isSameOrDescendantPath(d, scan, root)
		})
		if inLinkBaseDir && !nearScanPath {
			roots = append(roots, d.Clean(root))
		}
	}
	return roots
}

func anyOnDisk(ctx context.Context, roots []string, backend fsops.Backend) bool {
	return slices.ContainsFunc(roots, func(root string) bool {
		_, err := backend.Stat(ctx, root)
		return err == nil
	})
}

const unreadableLinkPeerSkip = "the other instance that shares this link base directory could not be read"

func underAnyDir(d fsops.PathDialect, path string, dirs []string) bool {
	return slices.ContainsFunc(dirs, func(dir string) bool { return isSameOrDescendantPath(d, path, dir) })
}

func (r *buildFileMapResult) skipLinkBaseDirsOf(d fsops.PathDialect, linkBaseDirs, peerRoots []string, warning string) {
	for _, dir := range linkBaseDirs {
		if scanRootsOverlap(d, []string{dir}, peerRoots) && !slices.Contains(r.unreadableLinkBaseDirs, dir) {
			r.unreadableLinkBaseDirs = append(r.unreadableLinkBaseDirs, dir)
		}
	}
	r.unreadableLinkPeers = append(r.unreadableLinkPeers, warning)
}

func (p *protectedPaths) skippingRootsBelow(root string, walkRoots []string) *protectedPaths {
	skipping := *p
	skipping.ignorePaths = slices.Clone(p.ignorePaths)
	for _, walkRoot := range walkRoots {
		if isSameOrDescendantPath(p.d, walkRoot, root) {
			skipping.ignorePaths = append(skipping.ignorePaths, walkRoot)
		}
	}
	return &skipping
}

func countScanPathRows(rows []OrphanFile) int {
	n := 0
	for i := range rows {
		if !rows[i].LinkBaseDirOnly {
			n++
		}
	}
	return n
}

type linkBaseDirWalk struct {
	orphans  []OrphanFile
	dirs     []AbandonedDir
	warnings []string
}

func walkLinkBaseDirs(ctx context.Context, baseRoots, walkRoots []string, protected *protectedPaths, gracePeriod time.Duration,
	backend fsops.Backend, instance *models.Instance, collectDirs bool, keys *fileKeys, progress *scanProgress, found int,
) (linkBaseDirWalk, error) {
	var walk linkBaseDirWalk
	for _, root := range baseRoots {
		gaps, incomplete := keys.gaps, keys.incomplete
		orphans, dirs, err := walkForScope(ctx, root, protected.skippingRootsBelow(root, walkRoots), gracePeriod, backend, instance, collectDirs, keys)
		switch {
		case ctx.Err() != nil:
			return walk, ctx.Err()
		case isMissingRoot(err):
		case err != nil:
			log.Warn().Err(err).Str("root", root).Msg("orphanscan: cannot read link base directory")
			keys.incomplete = incomplete
			walk.warnings = append(walk.warnings, fmt.Sprintf("Could not read link base directory %s, so this scan lists nothing from it: %v", root, err))
		case keys.gaps > gaps:
			keys.incomplete = incomplete
			walk.warnings = append(walk.warnings, fmt.Sprintf("Could not read every file in link base directory %s, so this scan lists nothing from it.", root))
		default:
			for i := range orphans {
				orphans[i].LinkBaseDirOnly = true
			}
			for i := range dirs {
				dirs[i].linkBaseDirOnly = true
			}
			walk.orphans = append(walk.orphans, orphans...)
			walk.dirs = append(walk.dirs, dirs...)
		}
		progress.rootDone(found + len(walk.orphans))
	}
	return walk, nil
}
