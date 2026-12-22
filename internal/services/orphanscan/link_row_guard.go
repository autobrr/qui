// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"time"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
)

const linkRowUsedByPeer = "another instance uses this path through another name"

type linkRowGuard struct {
	held      string
	protected *protectedPaths
}

func (s *Service) newLinkRowGuard(ctx context.Context, scanned *models.Instance, backend fsops.Backend, merged []int, rows []*models.OrphanScanFile) *linkRowGuard {
	if !slices.ContainsFunc(rows, func(f *models.OrphanScanFile) bool { return f.LinkBaseDirOnly }) {
		return nil
	}
	d := backend.Paths()
	candidates, err := s.getOverlapCandidateInstances(ctx, scanned, s.hostKeyPin(scanned))
	if err != nil {
		return &linkRowGuard{held: fmt.Sprintf("could not list the other instances, so link base directory rows are kept: %v", err)}
	}
	files := NewTorrentFileMap(d)
	var paths []string
	for _, inst := range candidates {
		if slices.Contains(merged, inst.ID) {
			continue
		}
		other, err := s.buildInstanceFileMap(ctx, inst.ID, scanned, 2*time.Minute, backend, true)
		if err != nil {
			return &linkRowGuard{held: fmt.Sprintf("could not read the torrents of instance %q, so link base directory rows are kept: %v", inst.Name, err)}
		}
		if len(other.skippedRoots) > 0 || len(other.metadataRoots) > 0 {
			return &linkRowGuard{held: fmt.Sprintf("instance %q has torrents whose files qui cannot list yet, so link base directory rows are kept", inst.Name)}
		}
		files.MergeFrom(other.fileMap)
		paths = append(paths, other.torrentPaths...)
	}
	if len(paths) == 0 {
		return nil
	}
	ids, err := collectInUseIDs(ctx, backend, scanned, paths, true)
	if err == nil {
		var dirs *inUseIDs
		if dirs, err = collectInUseIDs(ctx, backend, scanned, torrentDirs(d, paths, ids.fileDirs), true); err == nil {
			maps.Copy(ids.keys, dirs.keys)
		}
	}
	if err != nil {
		return &linkRowGuard{held: fmt.Sprintf("could not check the files of the other instances, so link base directory rows are kept: %v", err)}
	}
	return &linkRowGuard{protected: &protectedPaths{d: d, files: files, inUse: ids}}
}

func (g *linkRowGuard) keeps(ctx context.Context, backend fsops.Backend, row *models.OrphanScanFile) string {
	if g == nil || !row.LinkBaseDirOnly {
		return ""
	}
	if g.held != "" {
		return g.held
	}
	info, err := backend.Lstat(ctx, row.FilePath)
	if err != nil {
		return ""
	}
	if info.IsDir {
		if err := checkDirContainsInUseFile(ctx, row.FilePath, g.protected, backend); err != nil {
			return linkRowUsedByPeer
		}
		return ""
	}
	if held, err := g.protected.inUse.holds(ctx, backend, info); err != nil || held {
		return linkRowUsedByPeer
	}
	return ""
}
