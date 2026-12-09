// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"cmp"
	"context"
	"errors"
	"slices"
	"strings"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/pkg/hardlinktree"
)

func (j *job) linkFiles(ctx context.Context, targetFiles fsops.Backend) error {
	if j.made == nil {
		j.made = map[*groupFile]int64{}
	}
	src, d := j.srcFiles.Paths(), targetFiles.Paths()
	for _, f := range j.files {
		if f.onTarget {
			continue
		}
		source := src.Join(f.owner.src.torrent.SavePath, src.FromSlash(f.name))
		temp := d.Join(j.rootDir, d.FromSlash(j.tempName(f.rel)))
		if _, made := j.made[f]; made {
			f.linked = j.linkedTo(ctx, targetFiles, temp, source)
			continue
		}
		same, err := targetFiles.SameFilesystem(ctx, source, j.rootDir)
		if err != nil || !same {
			continue
		}
		plan, err := hardlinktree.BuildSingleFilePlan(d, j.rootDir, j.tempName(f.rel), source)
		if err != nil {
			return permanent("qui cannot place %s on %s: %v", f.rel, j.target.Name, err)
		}
		if _, err := targetFiles.HardlinkTree(ctx, plan); err != nil {
			j.logf("qui cannot link %s on %s, so it copies the file: %v", f.rel, j.target.Name, err)
			continue
		}
		j.made[f] = f.size
		f.linked = true
	}
	return nil
}

func (j *job) linkedTo(ctx context.Context, targetFiles fsops.Backend, temp, source string) bool {
	t, err := targetFiles.Lstat(ctx, temp)
	if err != nil {
		return false
	}
	s, err := j.srcFiles.Lstat(ctx, source)
	return err == nil && fsops.CompareFiles(j.target, t.FileID, j.source, s.FileID) == fsops.FilesSame
}

func linkedBytes(files []*groupFile) (int, int64) {
	var n int
	var size int64
	for _, f := range files {
		if f.linked {
			n++
			size += f.size
		}
	}
	return n, size
}

func (j *job) linkLeft(ctx context.Context) error {
	if j.reached(stepPlace) {
		j.restoreLinks()
		return nil
	}
	if !j.rec.Options.LeftEntry {
		return nil
	}
	switch j.rec.Way {
	case WayLocal, WaySFTP:
	case WayBitTorrent:
		j.logf("%s has the data of this torrent from an earlier Transfer, but %s, so the Transfer torrent passes every file.", j.target.Name, j.noLinksBy())
		return nil
	case WayNone:
		return nil
	}
	if err := j.unlinkRecorded(ctx); err != nil {
		return err
	}
	from, movedOf := map[*groupFile]string{}, map[*groupFile]string{}
	var todo []*groupFile
	j.linksSeparate = true
	for _, p := range j.parts {
		links, why := j.svc.linksFor(ctx, j.source.ID, p.Hash, j.target, j.rootPaths, p.src.files)
		if why != "" {
			j.logf("%s", why)
		}
		paired := false
		for _, f := range p.plan {
			g := j.byRel[p.rel(f)]
			to, ok := links.at[f.name]
			if _, made := j.made[g]; made || !ok || f.pad || g.onTarget || g.linked || from[g] != "" {
				continue
			}
			from[g], movedOf[g], paired = to, links.moved, true
			todo = append(todo, g)
		}
		j.linksSeparate = j.linksSeparate && (!paired || links.entry.SeparateCopy)
	}
	if len(todo) == 0 {
		return nil
	}
	if err := j.recordLinks(ctx, todo); err != nil {
		return err
	}
	d := j.rootPaths
	var linked []*groupFile
	var size int64
	for _, f := range todo {
		same, err := j.dstFiles.SameFilesystem(ctx, from[f], j.rootDir)
		switch {
		case errors.Is(err, fsops.ErrConnectionLost):
			return temporary("qui cannot link %s on %s: %w", f.rel, j.target.Name, targetError{err})
		case err != nil:
			j.logf("qui cannot link %s to the file of %s on %s, so it copies the file: %v", f.rel, movedOf[f], j.target.Name, err)
			continue
		case !same:
			j.logf("qui cannot link %s to the file of %s on %s, because the two folders are on different filesystems, so it copies the file.",
				f.rel, movedOf[f], j.target.Name)
			continue
		}
		plan, err := hardlinktree.BuildSingleFilePlan(d, j.rootDir, j.tempName(f.rel), from[f])
		if err == nil {
			_, err = j.dstFiles.HardlinkTree(ctx, plan)
		}
		if errors.Is(err, fsops.ErrConnectionLost) {
			return temporary("qui cannot link %s on %s: %w", f.rel, j.target.Name, targetError{err})
		}
		if err != nil {
			j.logf("qui cannot link %s to the file of %s on %s, so it copies the file: %v", f.rel, movedOf[f], j.target.Name, err)
			continue
		}
		j.made[f], f.fromLeft = f.size, true
		j.shareLink(f)
		linked = append(linked, f)
		size += f.size
	}
	if err := j.recordLinks(ctx, linked); err != nil {
		return err
	}
	switch n := len(linked); {
	case n == 1:
		j.logf("1 file (%s) is already on %s from an earlier Transfer, so qui links it to the file of %s there and copies nothing for it.",
			formatBytes(size), j.target.Name, movedNames(linked, movedOf))
	case n > 1:
		j.logf("%d files (%s) are already on %s from an earlier Transfer, so qui links them to the files of %s there and copies nothing for them.",
			n, formatBytes(size), j.target.Name, movedNames(linked, movedOf))
	}
	return nil
}

func (j *job) shareLink(f *groupFile) {
	orig := cmp.Or(f.hardlinkOf, f)
	if orig != f && orig.fromLeft {
		return
	}
	for _, g := range j.files {
		if g == orig || g.hardlinkOf == orig {
			g.hardlinkOf = f
		}
	}
	f.hardlinkOf = nil
}

func movedNames(files []*groupFile, movedOf map[*groupFile]string) string {
	var names []string
	for _, f := range files {
		if !slices.Contains(names, movedOf[f]) {
			names = append(names, movedOf[f])
		}
	}
	return strings.Join(names, ", ")
}

func (j *job) noLinksBy() string {
	if j.blind {
		return "qui cannot make hardlinks on " + j.target.Name + " without file access"
	}
	return "a Transfer torrent cannot make hardlinks"
}
