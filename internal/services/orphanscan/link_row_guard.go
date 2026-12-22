// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
)

const (
	linkRowInUse = "a torrent uses this path or something in it, possibly through another path"
	linkRowsKept = "so rows from link base directories are kept"
)

var errDanglingLink = errors.New("this is a link and its target is missing. Remove it yourself if no torrent needs it")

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
	paths := slices.Clone(own.torrentPaths)
	for _, inst := range peers {
		peer, err := s.buildInstanceFileMap(ctx, inst.ID, scanned, 2*time.Minute, backend, true)
		if err != nil {
			return &linkRowGuard{held: fmt.Sprintf("could not read the torrents of instance %q, %s: %v. Check that instance, then run a new scan", inst.Name, linkRowsKept, err)}
		}
		if held := peer.holdsLinkRows(fmt.Sprintf("instance %q", inst.Name)); held != "" {
			return &linkRowGuard{held: held}
		}
		paths = append(paths, peer.torrentPaths...)
	}
	if held := own.holdsLinkRows("this instance"); held != "" {
		return &linkRowGuard{held: held}
	}
	ids, err := collectInUseIDs(ctx, backend, scanned, slices.Concat(paths, torrentDirs(d, paths, nil)), true)
	if err != nil {
		return &linkRowGuard{held: fmt.Sprintf("could not check which files torrents use, %s: %v. Fix access to that path or remove the torrent, then run a new scan", linkRowsKept, err)}
	}
	return &linkRowGuard{protected: &protectedPaths{d: d, inUse: ids}}
}

func (r *buildFileMapResult) holdsLinkRows(who string) string {
	cause, wait := r.unlistedFiles()
	if cause == "" {
		return ""
	}
	return fmt.Sprintf("%s has %s, %s. %s, then run a new scan", who, cause, linkRowsKept, wait)
}

func (r *buildFileMapResult) unlistedFiles() (cause, wait string) {
	if pending := slices.Concat(r.metadataRoots, r.skippedRoots); len(pending) > 0 {
		return fmt.Sprintf("a torrent in %s whose files qBittorrent cannot list yet", pending[0]), "Wait until it lists them or remove the torrent"
	}
	if len(r.transferFolders) > 0 {
		return "a running Transfer", "Wait until it is done"
	}
	return "", ""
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
		if pathGone(err) {
			return false, errDanglingLink
		}
		if err != nil {
			return false, err
		}
		return g.protected.inUse.reaches(info)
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
		case entry.IsDir, entry.IsSymlink:
			folders = append(folders, entry.Path)
		}
	}
	if err = cmp.Or(err, ctx.Err()); err != nil {
		return false, err
	}
	infos, errs := fsops.StatAll(ctx, backend, folders)
	for i := range folders {
		if pathGone(errs[i]) {
			continue
		}
		if errs[i] != nil {
			return false, errs[i]
		}
		if !infos[i].IsDir {
			continue
		}
		if reached, err := g.protected.inUse.reaches(infos[i]); reached || err != nil {
			return reached, err
		}
	}
	return false, nil
}
