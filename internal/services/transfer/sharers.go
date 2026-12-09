// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"context"
	"errors"
	"fmt"
	"io/fs"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/pkg/infohash"
)

const (
	readInSameFolder = "a torrent in the same folder reads them"
	folderUnchecked  = "qui cannot check the folder of a torrent that reads them"
)

type removal struct {
	removes bool
	why     string
	apart   int
	judged  bool
	linked  []infohash.Hash
}

func keep(why string) removal { return removal{why: why} }

type movedEntries struct {
	folders map[fsops.FileKey]struct{}
	dirs    map[fsops.FileKey]struct{}
	files   map[fsops.FileKey]struct{}
}

func (j *job) apart(ctx context.Context, sharers []crossseed.LocalMatch) removal {
	if len(sharers) == 0 {
		return removal{removes: true, judged: true}
	}
	moved, err := j.movedEntries(ctx)
	if err != nil {
		return keep(folderUnchecked)
	}
	r := removal{removes: true, apart: len(sharers), judged: true}
	for _, m := range sharers {
		if why := j.sharerApart(ctx, m, moved); why != "" {
			return keep(why)
		}
		if hash, err := infohash.Parse(m.Hash); err == nil && m.MatchType == matchHardlink {
			r.linked = append(r.linked, hash)
		}
	}
	return r
}

func (j *job) linkedStay(r removal) []infohash.Hash {
	if r.judged {
		return r.linked
	}
	return infohash.ParseAll(j.rec.Options.LeavesLinked)
}

func (j *job) movedEntries(ctx context.Context) (movedEntries, error) {
	files, inst, err := j.svc.deps.Files.Require(ctx, j.source.ID, models.CapabilityTrustedIdentity)
	if err != nil {
		return movedEntries{}, err
	}
	d, id := files.Paths(), identityOn(inst)
	moved := movedEntries{folders: map[fsops.FileKey]struct{}{}, dirs: map[fsops.FileKey]struct{}{}, files: map[fsops.FileKey]struct{}{}}
	folders := map[string]fsops.FileKey{}
	for _, f := range j.files {
		p := d.Join(d.Clean(f.owner.SourceSavePath), d.FromSlash(f.name))
		switch key, err := id(files.Lstat(ctx, p)); {
		case errors.Is(err, fs.ErrNotExist):
		case err != nil:
			return movedEntries{}, err
		default:
			moved.files[key] = struct{}{}
		}
		for folder := d.Dir(p); ; folder = d.Dir(folder) {
			key, seen := folders[folder]
			if !seen {
				if key, err = id(files.Stat(ctx, folder)); err != nil {
					return movedEntries{}, err
				}
				folders[folder] = key
				moved.folders[key] = struct{}{}
			}
			if folder == d.Dir(p) {
				moved.dirs[key] = struct{}{}
			}
			if seen || d.Dir(folder) == folder {
				break
			}
		}
	}
	return moved, nil
}

func (j *job) sharerApart(ctx context.Context, m crossseed.LocalMatch, moved movedEntries) string {
	files, inst, err := j.svc.deps.Files.Require(ctx, m.InstanceID, models.CapabilityTrustedIdentity)
	if err != nil {
		return folderUnchecked
	}
	d, id := files.Paths(), identityOn(inst)
	save := d.Clean(d.FromSlash(m.SavePath))
	if !d.IsAbs(save) {
		return folderUnchecked
	}
	folder, err := id(files.Stat(ctx, save))
	if err != nil {
		return folderUnchecked
	}
	if _, same := moved.folders[folder]; same {
		return readInSameFolder
	}
	listed, err := j.svc.deps.Sync.GetTorrentFiles(ctx, m.InstanceID, m.Hash, qbittorrent.FileListRead{Freshness: qbittorrent.FilesUntilChanged()})
	if err != nil || listed == nil || len(*listed) == 0 {
		return folderUnchecked
	}
	for _, f := range *listed {
		p := d.Join(save, d.FromSlash(f.Name))
		info, err := files.Lstat(ctx, p)
		key, err := id(info, err)
		if err != nil {
			return folderUnchecked
		}
		if _, shared := moved.files[key]; !shared {
			continue
		}
		if info.Nlinks == 1 {
			return readInSameFolder
		}
		dir, err := id(files.Stat(ctx, d.Dir(p)))
		if err != nil {
			return folderUnchecked
		}
		if _, same := moved.dirs[dir]; same {
			return readInSameFolder
		}
	}
	return ""
}

func identityOn(inst *models.Instance) func(info *fsops.LstatInfo, err error) (fsops.FileKey, error) {
	return func(info *fsops.LstatInfo, err error) (fsops.FileKey, error) {
		if err != nil {
			return fsops.FileKey{}, err
		}
		if info.FileIDErr != nil {
			return fsops.FileKey{}, info.FileIDErr
		}
		key, ok := fsops.FileKeyOf(info.FileID, inst)
		if !ok {
			return fsops.FileKey{}, fmt.Errorf("no file identity on instance %d", inst.ID)
		}
		return key, nil
	}
}
