// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"slices"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/fsops"
)

func (j *job) linkName(name string) string {
	return fmt.Sprintf("%s.qui-link-%d", name, j.rec.ID)
}

func (j *job) checkName(f file) string {
	if f.onTarget {
		return j.linkName(f.name)
	}
	return j.tempName(f.name)
}

func (j *job) inTheWay(rel string) error {
	return permanent("Conflict: a file is in the way on %s at %s.", j.target.Name, j.targetPath(rel))
}

func cannotLook(instance string, err error) error {
	return temporary("qui cannot look for a file in the way on %s: %w", instance, err)
}

func (j *job) findOnTarget(ctx context.Context) error {
	for _, f := range j.files {
		for _, name := range []string{j.tempName(f.rel), j.tempName(f.rel) + incompleteExt, j.linkName(f.rel), j.linkName(f.rel) + incompleteExt} {
			_, err := j.root.Lstat(ctx, name)
			switch {
			case errors.Is(err, fs.ErrNotExist):
			case err != nil:
				return cannotLook(j.target.Name, err)
			default:
				return j.inTheWay(name)
			}
		}
		info, err := j.root.Lstat(ctx, f.rel)
		switch {
		case errors.Is(err, fs.ErrNotExist):
			continue
		case err != nil:
			return cannotLook(j.target.Name, err)
		case !info.Mode.IsRegular() || info.Size != f.size:
			return j.inTheWay(f.rel)
		}
		f.onTarget = true
	}
	j.markOnTarget()
	return nil
}

func (j *job) markOnTarget() {
	for _, p := range j.parts {
		for i := range p.plan {
			if f := &p.plan[i]; !f.pad {
				f.onTarget = j.byRel[p.rel(*f)].onTarget
			}
		}
	}
}

func (p *part) hasOnTarget() bool {
	return slices.ContainsFunc(p.plan, func(f file) bool { return f.onTarget })
}

func (j *job) headStart(ctx context.Context) error {
	var check []*part
	for _, p := range j.parts {
		p.sameAsSource = j.sameAsSource(ctx, p)
		if (p.hasOnTarget() || j.hasLinks(p)) && !p.sameAsSource {
			check = append(check, p)
		}
	}
	if len(check) == 0 {
		return nil
	}
	if err := j.step(ctx, StateChecking, "check the files on the target"); err != nil {
		return err
	}
	for _, p := range check {
		if err := j.checkHeadStart(ctx, p); err != nil {
			return err
		}
	}
	checked := map[*groupFile]bool{}
	var size int64
	for _, p := range check {
		for _, f := range p.plan {
			if g := j.byRel[p.rel(f)]; f.onTarget && !checked[g] {
				checked[g] = true
				size += g.size
			}
		}
	}
	if len(checked) > 0 {
		j.logf("Head start: %d files (%s) were on %s before the Transfer and passed the check.", len(checked), formatBytes(size), j.target.Name)
	}
	return j.step(ctx, StateCopying, "copy the missing files")
}

func (j *job) hasLinks(p *part) bool {
	return slices.ContainsFunc(p.plan, func(f file) bool { return !f.pad && j.byRel[p.rel(f)].fromLeft })
}

func (j *job) checkHeadStart(ctx context.Context, p *part) error {
	states, err := j.checkOnTarget(ctx, p)
	if err != nil {
		return err
	}
	info := p.src.info
	for _, f := range p.plan {
		g := j.byRel[p.rel(f)]
		if !f.onTarget && (f.pad || !g.fromLeft) {
			continue
		}
		first, end := (f.offset+info.PieceLength-1)/info.PieceLength, (f.offset+f.size)/info.PieceLength
		if f.offset+f.size == info.TotalLength() {
			end = int64(len(states))
		}
		for piece := first; piece < end; piece++ {
			if states[piece] == qbt.PieceStateAlreadyDownloaded {
				continue
			}
			if f.onTarget {
				return j.differs(p, f)
			}
			if err := j.linkFailed(ctx, g, "failed the check"); err != nil {
				return err
			}
			break
		}
	}
	if j.rec.Way == WayBitTorrent {
		if err := j.sameEdges(ctx, p, states); err != nil {
			return err
		}
	}
	if err := j.sameLinkEdges(ctx, p, states); err != nil {
		return err
	}
	p.headStartProven = !slices.ContainsFunc(states, func(s qbt.PieceState) bool { return s != qbt.PieceStateAlreadyDownloaded })
	return nil
}

func (j *job) linkFailed(ctx context.Context, f *groupFile, why string) error {
	j.brokenLinks = true
	j.logf("The link of %s on %s %s, so qui removes the link and copies the file.", f.rel, j.target.Name, why)
	if err := j.dropLink(ctx, f); err != nil || j.linksCopyLater(f) {
		return err
	}
	_, err := j.reserve(ctx, f.size)
	return err
}

func (j *job) sameLinkEdges(ctx context.Context, p *part, states []qbt.PieceState) error {
	for _, f := range p.plan {
		g := j.byRel[p.rel(f)]
		if f.pad || !g.fromLeft {
			continue
		}
		same, err := j.sameEdgesOf(ctx, p, f, j.tempName(p.rel(f)), states)
		switch {
		case err != nil:
			err = j.linkFailed(ctx, g, fmt.Sprintf("cannot be compared with the file on %s (%v)", j.source.Name, err))
		case !same:
			err = j.linkFailed(ctx, g, "differs from the file on "+j.source.Name)
		}
		if err != nil {
			return err
		}
	}
	if !j.brokenLinks {
		return nil
	}
	return j.recordLinks(ctx, slices.DeleteFunc(slices.Clone(j.files), func(f *groupFile) bool { return !f.fromLeft }))
}

func (j *job) sameAsSource(ctx context.Context, p *part) bool {
	switch j.rec.Way {
	case WayLocal, WayNone, WaySFTP:
	case WayBitTorrent:
		return false
	}
	src := j.srcFiles.Paths()
	files := 0
	for _, f := range p.plan {
		if f.pad {
			continue
		}
		name := p.rel(f)
		switch g := j.byRel[name]; {
		case g.onTarget:
		case g.linked:
			name = j.tempName(name)
		default:
			return false
		}
		if !j.linkedTo(ctx, j.dstFiles, j.targetPath(name), src.Join(p.src.torrent.SavePath, src.FromSlash(f.name))) {
			return false
		}
		files++
	}
	return files > 0
}

func (j *job) differs(p *part, f file) error {
	return permanent("Conflict: the file at %s on %s differs from the torrent.", j.targetPath(p.rel(f)), j.target.Name)
}

var errNoSourceFiles = errors.New("qui cannot read the files of the Transfer source")

func (j *job) sameEdges(ctx context.Context, p *part, states []qbt.PieceState) error {
	for _, f := range p.plan {
		if !f.onTarget {
			continue
		}
		same, err := j.sameEdgesOf(ctx, p, f, p.rel(f), states)
		switch {
		case errors.Is(err, errNoSourceFiles):
			return permanent("Conflict: qui cannot check a part of the file at %s on %s, because it cannot read the files on %s.",
				j.targetPath(p.rel(f)), j.target.Name, j.source.Name)
		case err != nil:
			return err
		case !same:
			return j.differs(p, f)
		}
	}
	return nil
}

func (j *job) sameEdgesOf(ctx context.Context, p *part, f file, name string, states []qbt.PieceState) (bool, error) {
	length := p.src.info.PieceLength
	end := f.offset + f.size
	for from := f.offset; from < end; from = (from/length + 1) * length {
		if states[from/length] == qbt.PieceStateAlreadyDownloaded {
			continue
		}
		if j.srcFiles == nil {
			return false, errNoSourceFiles
		}
		to := min((from/length+1)*length, end)
		if same, err := j.sameBytes(ctx, p, f, name, from-f.offset, to-from); err != nil || !same {
			return false, err
		}
	}
	return true, nil
}

func (j *job) sameBytes(ctx context.Context, p *part, f file, name string, offset, n int64) (bool, error) {
	paths := j.srcFiles.Paths()
	theirs, ours := make([]byte, n), make([]byte, n)
	if err := readAt(ctx, j.srcFiles, paths.Join(p.src.torrent.SavePath, paths.FromSlash(f.name)), offset, ours); err != nil {
		return false, temporary("qui cannot read %s on %s: %v", f.name, j.source.Name, err)
	}
	if err := readAt(ctx, j.dstFiles, j.targetPath(name), offset, theirs); err != nil {
		return false, temporary("qui cannot read %s on %s: %v", j.targetPath(name), j.target.Name, err)
	}
	return bytes.Equal(theirs, ours), nil
}

func readAt(ctx context.Context, files fsops.Backend, name string, offset int64, into []byte) error {
	r, err := files.OpenRead(ctx, name, offset)
	if err != nil {
		return err
	}
	defer r.Close()
	_, err = io.ReadFull(r, into)
	return err
}

func (j *job) link(ctx context.Context, p *part) error {
	for _, f := range p.plan {
		if !f.onTarget {
			continue
		}
		err := j.root.Link(ctx, p.rel(f), j.linkName(p.rel(f)))
		if errors.Is(err, fsops.ErrConnectionLost) {
			return temporary("qui cannot link %s on %s: %w", p.rel(f), j.target.Name, targetError{err})
		}
		if err != nil {
			return permanent("Conflict: qui cannot check the file at %s on %s, because it cannot make a hardlink there: %v",
				j.targetPath(p.rel(f)), j.target.Name, err)
		}
	}
	return nil
}

func (j *job) unlink(ctx context.Context, p *part) {
	for _, f := range p.plan {
		if f.onTarget {
			j.remove(ctx, j.linkName(p.rel(f)), j.linkName(p.rel(f))+incompleteExt)
		}
	}
}
