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
		key := fsops.NormalizePath(d, dir)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		dirs = append(dirs, dir)
	}
	return dirs
}

func unreachedLinkBaseDirs(d fsops.PathDialect, baseDirs, walkRoots []string) []string {
	var unreached []string
	for _, dir := range baseDirs {
		if !slices.ContainsFunc(walkRoots, func(root string) bool { return isSameOrDescendantPath(d, dir, root) }) {
			unreached = append(unreached, dir)
		}
	}
	return unreached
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

func markLinkBaseDirOnly(d fsops.PathDialect, walkRoots []string, rows []OrphanFile) {
	reached := newScanRootMatcher(d, walkRoots)
	for i := range rows {
		rows[i].LinkBaseDirOnly = reached.find(rows[i].Path) == ""
	}
}

func countTodayRows(rows []OrphanFile) int {
	n := 0
	for i := range rows {
		if !rows[i].LinkBaseDirOnly {
			n++
		}
	}
	return n
}

type linkBaseDirWalk struct {
	orphans []OrphanFile
	dirs    []AbandonedDir
	notes   []string
}

func walkLinkBaseDirs(ctx context.Context, baseRoots, walkRoots []string, protected *protectedPaths, gracePeriod time.Duration,
	backend fsops.Backend, instance *models.Instance, collectDirs bool, keys *fileKeys, progress *scanProgress, found int,
) (linkBaseDirWalk, error) {
	var walk linkBaseDirWalk
	for _, root := range baseRoots {
		denied, incomplete := keys.denied, keys.incomplete
		orphans, dirs, err := walkForScope(ctx, root, protected.skippingRootsBelow(root, walkRoots), gracePeriod, backend, instance, collectDirs, keys)
		switch {
		case ctx.Err() != nil:
			return walk, ctx.Err()
		case isMissingRoot(err):
			walk.notes = append(walk.notes, fmt.Sprintf("Link base directory %s does not exist, so the scan did not look in it.", root))
		case err != nil:
			log.Warn().Err(err).Str("root", root).Msg("orphanscan: cannot read link base directory")
			keys.incomplete = incomplete
			walk.notes = append(walk.notes, fmt.Sprintf("Could not read link base directory %s, so the scan lists nothing from it: %v", root, err))
		case keys.denied > denied:
			keys.incomplete = incomplete
			walk.notes = append(walk.notes, fmt.Sprintf("Could not read every folder in link base directory %s, so the scan lists nothing from it.", root))
		default:
			walk.orphans = append(walk.orphans, orphans...)
			walk.dirs = append(walk.dirs, dirs...)
		}
		progress.rootDone(found + len(walk.orphans))
	}
	return walk, nil
}
