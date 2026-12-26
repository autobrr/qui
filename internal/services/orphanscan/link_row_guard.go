// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
)

const (
	linkRowInUse = "a torrent uses this path or something in it, possibly through another path"
	linkRowsKept = "so rows from link base directories are kept"
)

var (
	errRowIsLink = errors.New("it became a symbolic link after the scan. Remove it yourself if no torrent needs it")
	errHoldsLink = errors.New("it holds a symbolic link that a torrent may go through. Remove it yourself if no torrent needs it")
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
	paths := slices.Clone(own.torrentPaths)
	for _, inst := range append(peers, scanned) {
		who, timeout := fmt.Sprintf("instance %q", inst.Name), 2*time.Minute
		if inst.ID == scanned.ID {
			who, timeout = "this instance", 5*time.Minute
		}
		read, err := s.buildInstanceFileMap(ctx, inst.ID, scanned, timeout, backend, fileMapRead{paths: true, helperTorrents: true})
		if err != nil {
			return &linkRowGuard{held: fmt.Sprintf("could not read the torrents of %s, %s: %v. Check that instance, then run a new scan", who, linkRowsKept, err)}
		}
		if held := read.holdsLinkRows(who); held != "" {
			return &linkRowGuard{held: held}
		}
		files.MergeFrom(read.fileMap)
		paths = append(paths, read.torrentPaths...)
	}
	if held := own.holdsLinkRows("this instance"); held != "" {
		return &linkRowGuard{held: held}
	}
	ids, err := collectInUseIDs(ctx, backend, scanned, slices.Concat(paths, torrentDirs(d, paths, nil)), true)
	if err != nil {
		return &linkRowGuard{held: fmt.Sprintf("could not check which files torrents use, %s: %v. Fix access to that path or remove the torrent, then run a new scan", linkRowsKept, err)}
	}
	return &linkRowGuard{protected: &protectedPaths{d: d, files: files, inUse: ids}}
}

func (r *buildFileMapResult) holdsLinkRows(who string) string {
	cause, wait := r.unlistedFiles()
	if cause == "" {
		return ""
	}
	return fmt.Sprintf("%s has %s, %s. %s, then run a new scan", who, cause, linkRowsKept, wait)
}

func (r *buildFileMapResult) unlistedFiles() (cause, wait string) {
	if pending := slices.Concat(r.metadataRoots, r.skippedRoots, r.linkPeers.pendingRoots); len(pending) > 0 {
		return fmt.Sprintf("a torrent in %s whose files qBittorrent cannot list yet", pending[0]), "Wait until it lists them or remove the torrent"
	}
	if len(r.transferFolders)+len(r.linkPeers.transferFolders) > 0 {
		return "a running Transfer", "Wait until it is done"
	}
	return "", ""
}

func (g *linkRowGuard) runMessage() string {
	if g == nil || g.held == "" {
		return ""
	}
	return strings.ToUpper(g.held[:1]) + g.held[1:] + "."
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
	if g.protected.torrentFile(path) || g.protected.torrentFileIn(path) {
		return true, nil
	}
	info, err := backend.Lstat(ctx, path)
	if pathGone(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if info.IsSymlink {
		return false, errRowIsLink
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
	folders, hasLink, err := foldersIn(ctx, backend, dir)
	if err != nil {
		return false, err
	}
	for _, info := range folders {
		if reached, err := g.protected.inUse.reaches(info); reached || err != nil {
			return reached, err
		}
	}
	if hasLink {
		return false, errHoldsLink
	}
	return false, nil
}

func (s *Service) skipHeldLinkRows(ctx context.Context, guard *linkRowGuard, rows []*models.OrphanScanFile) []*models.OrphanScanFile {
	if guard == nil || guard.held == "" {
		return rows
	}
	return slices.DeleteFunc(rows, func(row *models.OrphanScanFile) bool {
		if row.LinkBaseDirOnly {
			s.updateFileStatus(ctx, row.ID, "skipped", guard.held)
		}
		return row.LinkBaseDirOnly
	})
}
