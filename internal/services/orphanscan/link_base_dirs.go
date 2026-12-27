// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"slices"
	"time"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/linktree"
)

func linkBaseDirs(ctx context.Context, backend fsops.Backend, instance *models.Instance) []string {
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

func unreachedLinkBaseDirs(ctx context.Context, baseDirs, walkRoots []string, backend fsops.Backend, instance *models.Instance) []string {
	d := backend.Paths()
	var unreached []string
	for _, dir := range baseDirs {
		reached := slices.ContainsFunc(walkRoots, func(root string) bool {
			ancestor, ok := ancestorMatching(d, dir, root)
			return ok && isSameRoot(ctx, ancestor, root, backend, instance) && walkEnters(ctx, d, dir, ancestor, backend)
		})
		if !reached {
			unreached = append(unreached, dir)
		}
	}
	return unreached
}

func walkEnters(ctx context.Context, d fsops.PathDialect, dir, ancestor string, backend fsops.Backend) bool {
	dir = d.Clean(dir)
	var chain []string
	for p := dir; p != ancestor && d.Dir(p) != p; {
		p = d.Dir(p)
		chain = append(chain, p)
	}
	cache := make(map[string]cachedLstat, len(chain)+1)
	for _, p := range append(chain, dir) {
		info, err := backend.Lstat(ctx, p)
		cache[p] = cachedLstat{info: info, err: err}
	}
	return isCoveredByWalk(dir, chain, cache)
}

func linkBaseDirAncestorKeys(ctx context.Context, backend fsops.Backend, instance *models.Instance, dirs []string) (map[fsops.FileKey]struct{}, error) {
	d := backend.Paths()
	keys := make(map[fsops.FileKey]struct{})
	var lookupErr error
	for _, dir := range dirs {
		var failed error
		throughLink := false
		for p := d.Clean(dir); ; p = d.Dir(p) {
			info, err := backend.Stat(ctx, p)
			if err != nil {
				if !pathGone(err) && !errors.Is(err, fs.ErrPermission) {
					failed = err
				}
			} else if info.FileIDErr != nil {
				failed = info.FileIDErr
			} else if key, err := fileKey(info, instance); err == nil {
				keys[key] = struct{}{}
			}
			entry, err := backend.Lstat(ctx, p)
			if (err == nil && entry.IsSymlink) || errors.Is(err, fsops.ErrConnectionLost) {
				throughLink = true
			}
			if d.Dir(p) == p {
				break
			}
		}
		if throughLink && failed != nil {
			lookupErr = failed
		}
	}
	return keys, lookupErr
}

func ancestorMatching(d fsops.PathDialect, path, root string) (string, bool) {
	key := fsops.NormalizePath(d, root)
	for p := d.Clean(path); ; p = d.Dir(p) {
		if fsops.NormalizePath(d, p) == key {
			return p, true
		}
		if d.Dir(p) == p {
			return "", false
		}
	}
}

func onDisk(ctx context.Context, dirs []string, backend fsops.Backend) []string {
	return slices.DeleteFunc(slices.Clone(dirs), func(dir string) bool {
		_, err := backend.Stat(ctx, dir)
		return isMissingRoot(err)
	})
}

func underAnyDir(d fsops.PathDialect, path string, dirs []string) bool {
	return slices.ContainsFunc(dirs, func(dir string) bool { return isSameOrDescendantPath(d, path, dir) })
}

func withoutHeldLinkBaseDirs(d fsops.PathDialect, baseRoots, held []string, holder string) (walk, warnings []string) {
	for _, root := range baseRoots {
		if underAnyDir(d, root, held) {
			warnings = append(warnings, fmt.Sprintf("%s holds link base directory %s, so this scan lists nothing from it.", holder, root))
			continue
		}
		walk = append(walk, root)
	}
	return walk, warnings
}

func dropRowsHolding(d fsops.PathDialect, rows []OrphanFile, paths []string) []OrphanFile {
	return slices.DeleteFunc(rows, func(row OrphanFile) bool {
		return slices.ContainsFunc(paths, func(path string) bool { return isSameOrDescendantPath(d, path, row.Path) })
	})
}

func withoutDiscUnits(d fsops.PathDialect, rows []OrphanFile) []OrphanFile {
	var units []string
	for i := range rows {
		if rows[i].isDiscUnit {
			units = append(units, rows[i].Path)
		}
	}
	return dropRowsHolding(d, rows, units)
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

func (p *protectedPaths) withLinkPeers(result *buildFileMapResult) *protectedPaths {
	linked := p.ignoring(slices.Concat(result.metadataRoots, result.linkPeers.pendingRoots, result.linkPeers.transferFolders))
	if result.linkPeers.files != nil {
		linked.files = NewTorrentFileMap(p.d)
		linked.files.MergeFrom(p.files)
		linked.files.MergeFrom(result.linkPeers.files)
	}
	return linked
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

func dropLinkRowsOfScanPathEntries(ctx context.Context, backend fsops.Backend, instance *models.Instance, rows []OrphanFile) []OrphanFile {
	if n := countScanPathRows(rows); n == 0 || n == len(rows) {
		return rows
	}
	d := backend.Paths()
	dirs := make([]string, len(rows))
	for i := range rows {
		dirs[i] = d.Dir(rows[i].Path)
	}
	ids := readDirIDs(ctx, backend, instance, dirs)
	type entry struct {
		dir  fsops.FileKey
		name string
	}
	scanned := make(map[entry]struct{})
	for i := range rows {
		if id, ok := ids[d.Dir(rows[i].Path)]; ok && !rows[i].LinkBaseDirOnly {
			scanned[entry{id, d.Base(rows[i].Path)}] = struct{}{}
		}
	}
	return slices.DeleteFunc(rows, func(row OrphanFile) bool {
		id, ok := ids[d.Dir(row.Path)]
		_, both := scanned[entry{id, d.Base(row.Path)}]
		return ok && both && row.LinkBaseDirOnly
	})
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

func isLink(ctx context.Context, backend fsops.Backend, path string) bool {
	info, err := backend.Lstat(ctx, path)
	return err == nil && info.IsSymlink
}

func walkLinkBaseDirs(ctx context.Context, baseRoots, walkRoots []string, protected *protectedPaths, gracePeriod time.Duration,
	backend fsops.Backend, instance *models.Instance, collectDirs bool, keys *fileKeys, progress *scanProgress, found int,
) (linkBaseDirWalk, error) {
	var walk linkBaseDirWalk
	for _, root := range baseRoots {
		incomplete, before := keys.incomplete, len(keys.refs)
		keys.gaps = 0
		orphans, dirs, err := walkForScope(ctx, root, protected.skippingRootsBelow(root, walkRoots), gracePeriod, backend, instance, collectDirs, keys)
		switch {
		case ctx.Err() != nil:
			return walk, ctx.Err()
		case isMissingRoot(err):
		case isLink(ctx, backend, root):
			keys.incomplete = incomplete
			walk.warnings = append(walk.warnings, fmt.Sprintf("Link base directory %s is a symbolic link, so this scan does not walk it. Set the folder that it points to instead.", root))
		case err != nil:
			log.Warn().Err(err).Str("root", root).Msg("orphanscan: cannot read link base directory")
			keys.incomplete = incomplete
			keys.forgetOthers(before)
			walk.warnings = append(walk.warnings, fmt.Sprintf("Could not read link base directory %s, so this scan lists nothing from it: %v", root, err))
		case keys.gaps > 0:
			keys.incomplete = incomplete
			keys.forgetOthers(before)
			walk.warnings = append(walk.warnings, fmt.Sprintf("Could not read every file in link base directory %s, so this scan lists nothing from it. The first path is %s.", root, keys.firstGap))
		default:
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
		progress.rootDone(found + len(walk.orphans))
	}
	return walk, nil
}
