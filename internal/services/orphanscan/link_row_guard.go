// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"time"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
)

const (
	linkRowInUse     = "a torrent uses this path or something in it, possibly under another name"
	linkRowsKept     = "so rows from link base directories are kept"
	linkRowsUnlisted = "has a torrent or a Transfer whose files qui cannot list yet, " + linkRowsKept + ". Wait for it or remove it, then run a new scan"
)

type linkRowGuard struct {
	held      string
	protected *protectedPaths
}

func (s *Service) newLinkRowGuard(ctx context.Context, scanned *models.Instance, backend fsops.Backend, own *buildFileMapResult, rows []*models.OrphanScanFile) *linkRowGuard {
	if !slices.ContainsFunc(rows, func(f *models.OrphanScanFile) bool { return f.LinkBaseDirOnly }) {
		return nil
	}
	d := backend.Paths()
	peers, err := s.getOverlapCandidateInstances(ctx, scanned, s.hostKeyPin(scanned))
	if err != nil {
		return &linkRowGuard{held: fmt.Sprintf("could not list the other instances, %s: %v", linkRowsKept, err)}
	}
	files := NewTorrentFileMap(d)
	files.MergeFrom(own.fileMap)
	paths := slices.Clone(own.torrentPaths)
	for _, inst := range peers {
		peer, err := s.buildInstanceFileMap(ctx, inst.ID, scanned, 2*time.Minute, backend, true)
		if err != nil {
			return &linkRowGuard{held: fmt.Sprintf("could not read the torrents of instance %q, %s: %v", inst.Name, linkRowsKept, err)}
		}
		if peer.hasUnlistedFiles() {
			return &linkRowGuard{held: fmt.Sprintf("instance %q %s", inst.Name, linkRowsUnlisted)}
		}
		files.MergeFrom(peer.fileMap)
		paths = append(paths, peer.torrentPaths...)
	}
	if own.hasUnlistedFiles() {
		return &linkRowGuard{held: "this instance " + linkRowsUnlisted}
	}
	ids, err := collectInUseIDs(ctx, backend, scanned, paths, true)
	if err == nil {
		var dirs *inUseIDs
		if dirs, err = collectInUseIDs(ctx, backend, scanned, torrentDirs(d, paths, ids.fileDirs), true); err == nil {
			maps.Copy(ids.keys, dirs.keys)
		}
	}
	if err != nil {
		return &linkRowGuard{held: fmt.Sprintf("could not check which files torrents use, %s: %v", linkRowsKept, err)}
	}
	return &linkRowGuard{protected: &protectedPaths{d: d, files: files, inUse: ids}}
}

func (r *buildFileMapResult) hasUnlistedFiles() bool {
	return len(r.skippedRoots) > 0 || len(r.metadataRoots) > 0 || len(r.transferFolders) > 0
}

func (g *linkRowGuard) keeps(ctx context.Context, backend fsops.Backend, row *models.OrphanScanFile) string {
	if g == nil || !row.LinkBaseDirOnly {
		return ""
	}
	if g.held != "" {
		return g.held
	}
	used, err := g.uses(ctx, backend, row.FilePath)
	switch {
	case err != nil:
		return fmt.Sprintf("could not check whether a torrent uses this path: %v", err)
	case used:
		return linkRowInUse
	}
	return ""
}

func (g *linkRowGuard) uses(ctx context.Context, backend fsops.Backend, path string) (bool, error) {
	info, err := backend.Lstat(ctx, path)
	if err == nil && info.IsSymlink {
		info, err = backend.Stat(ctx, path)
		if err == nil {
			return g.protected.inUse.reaches(info)
		}
	}
	if pathGone(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !info.IsDir {
		return g.protected.inUse.holds(ctx, backend, info)
	}
	err = checkDirContainsInUseFile(ctx, path, g.protected, backend)
	if errors.Is(err, ErrInUse) {
		return true, nil
	}
	if err != nil {
		return false, err
	}
	return g.reachesFolderIn(ctx, backend, path)
}

func (g *linkRowGuard) reachesFolderIn(ctx context.Context, backend fsops.Backend, dir string) (bool, error) {
	walkCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	entries, err := backend.WalkDir(walkCtx, dir, fsops.WalkOptions{EmitStatErrors: true})
	if pathGone(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	var folders []string
	for entry := range entries {
		switch {
		case pathGone(entry.Err):
		case entry.Err != nil:
			err = entry.Err
		case entry.StatErr != nil && !pathGone(entry.StatErr):
			err = entry.StatErr
		case entry.IsDir:
			folders = append(folders, entry.Path)
		}
	}
	if err = cmp.Or(err, ctx.Err()); err != nil {
		return false, err
	}
	infos, errs := fsops.LstatAll(ctx, backend, folders)
	for i := range folders {
		if pathGone(errs[i]) {
			continue
		}
		if errs[i] != nil {
			return false, errs[i]
		}
		if reached, err := g.protected.inUse.reaches(infos[i]); reached || err != nil {
			return reached, err
		}
	}
	return false, nil
}
