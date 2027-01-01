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

func configuredLinkBaseDirs(ctx context.Context, backend fsops.Backend, instance *models.Instance) []string {
	d := backend.Paths()
	var dirs []string
	for _, dir := range linktree.ParseBaseDirs(instance.HardlinkBaseDir) {
		dir = d.Clean(dir)
		if d.IsAbs(dir) && !isAbsoluteFilesystemRoot(d, dir) {
			dirs = append(dirs, dir)
		}
	}
	return dedupeCaseVariantRoots(ctx, dirs, backend, instance)
}

func unreachedLinkBaseDirs(ctx context.Context, baseDirs, walkRoots []string, backend fsops.Backend) []string {
	return slices.DeleteFunc(pruneNestedScanRoots(ctx, slices.Concat(walkRoots, baseDirs), backend), func(root string) bool {
		if slices.Contains(walkRoots, root) {
			return true
		}
		_, err := backend.Stat(ctx, root)
		return isMissingRoot(err)
	})
}

func (p *protectedPaths) ignoring(paths []string) *protectedPaths {
	ignoring := *p
	ignoring.ignorePaths = slices.Concat(p.ignorePaths, paths)
	ignoring.normIgnorePaths = slices.Clone(p.normIgnorePaths)
	for _, path := range paths {
		ignoring.normIgnorePaths = append(ignoring.normIgnorePaths, fsops.NormalizePath(p.d, path))
	}
	return &ignoring
}

type linkPeerProtection struct {
	files           *TorrentFileMap
	pendingRoots    []string
	transferFolders []string
}

func (l *linkPeerProtection) merge(d fsops.PathDialect, peer *buildFileMapResult) {
	if l.files == nil {
		l.files = NewTorrentFileMap(d)
	}
	l.files.MergeFrom(peer.fileMap)
	l.pendingRoots = mergeRootLists(d, l.pendingRoots, peer.metadataRoots, peer.skippedRoots)
	l.transferFolders = mergeRootLists(d, l.transferFolders, peer.transferFolders)
}

func (p *protectedPaths) forLinkBaseDirs(baseRoots, walkRoots []string, result *buildFileMapResult) *protectedPaths {
	walked := slices.DeleteFunc(slices.Clone(walkRoots), func(root string) bool {
		return !slices.ContainsFunc(baseRoots, func(base string) bool { return isSameOrDescendantPath(p.d, root, base) })
	})
	linked := p.ignoring(slices.Concat(walked, result.metadataRoots, result.linkPeers.pendingRoots, result.linkPeers.transferFolders))
	if result.linkPeers.files != nil {
		linked.files = NewTorrentFileMap(p.d)
		linked.files.MergeFrom(p.files)
		linked.files.MergeFrom(result.linkPeers.files)
	}
	return linked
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
	walked   []string
	warnings []string
}

func isSymlink(ctx context.Context, backend fsops.Backend, path string) bool {
	info, err := backend.Lstat(ctx, path)
	return err == nil && info.IsSymlink
}

func walkLinkBaseDirs(ctx context.Context, baseRoots []string, protected *protectedPaths, gracePeriod time.Duration,
	backend fsops.Backend, instance *models.Instance, collectDirs bool, keys *fileKeys, progress *scanProgress, found int,
) (linkBaseDirWalk, error) {
	var walk linkBaseDirWalk
	for _, root := range baseRoots {
		incomplete := keys.incomplete
		keys.gap = ""
		orphans, dirs, err := walkForScope(ctx, root, protected, gracePeriod, backend, instance, collectDirs, keys)
		switch {
		case ctx.Err() != nil:
			return walk, ctx.Err()
		case isSymlink(ctx, backend, root):
			walk.warnings = append(walk.warnings, fmt.Sprintf("Link base directory %s is a symbolic link, so this scan does not walk it. Set the folder that it points to instead.", root))
		case err != nil:
			log.Warn().Err(err).Str("root", root).Msg("orphanscan: cannot read link base directory")
			walk.warnings = append(walk.warnings, fmt.Sprintf("Could not read link base directory %s, so this scan lists nothing from it: %v", root, err))
		case keys.gap != "":
			walk.warnings = append(walk.warnings, fmt.Sprintf("Could not read every file in link base directory %s, so this scan lists nothing from it. The first path is %s.", root, keys.gap))
		default:
			incomplete = keys.incomplete
			walk.walked = append(walk.walked, root)
			for i := range orphans {
				orphans[i].LinkBaseDirOnly = true
			}
			for _, dir := range dirs {
				if !protected.ignored(dir.Path) {
					dir.linkBaseDirOnly = true
					walk.dirs = append(walk.dirs, dir)
				}
			}
			walk.orphans = append(walk.orphans, orphans...)
		}
		keys.incomplete = incomplete
		progress.rootDone(found + len(walk.orphans))
	}
	return walk, nil
}
