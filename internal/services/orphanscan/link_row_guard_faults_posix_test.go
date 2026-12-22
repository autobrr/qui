// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

//go:build !windows

package orphanscan

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
)

var errLstat = errors.New("input/output error")

type failingLstat struct {
	fsops.Backend
	path string
	left int
}

func (b *failingLstat) Lstat(ctx context.Context, path string) (*fsops.LstatInfo, error) {
	if path == b.path && b.left > 0 {
		b.left--
		return nil, errLstat
	}
	return b.Backend.Lstat(ctx, path)
}

func TestLinkRowGuard_ARowItCannotLookUpStays(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) { writeFile(t, a.link("T", "x.mkv")) })
	a.svc.backendPool = fsops.NewPool(linkInstanceGetter{a.instance}, &failingLstat{Backend: local.NewBackend(), path: a.link("T", "x.mkv"), left: 1})
	a.add(2, hPeer, a.alias("T"), qbt.TorrentStatePausedUp, "x.mkv")

	a.requireKept(t, "links/T/x.mkv", errLstat.Error())
	require.FileExists(t, a.link("T", "x.mkv"))
}

type faultyFolderWalk struct {
	fsops.Backend
	dir      string
	content  bool
	startErr error
	entry    fsops.WalkEntry
	statErr  error
	info     *fsops.LstatInfo
}

func (b *faultyFolderWalk) WalkDir(ctx context.Context, root string, opts fsops.WalkOptions) (<-chan fsops.WalkEntry, error) {
	if root != b.dir || opts.WantFileID != b.content || !opts.EmitStatErrors {
		return b.Backend.WalkDir(ctx, root, opts)
	}
	if b.startErr != nil {
		return nil, b.startErr
	}
	entries := make(chan fsops.WalkEntry, 1)
	b.entry.Path = filepath.Join(root, "ghost")
	entries <- b.entry
	close(entries)
	return entries, nil
}

func (b *faultyFolderWalk) Stat(ctx context.Context, path string) (*fsops.LstatInfo, error) {
	if filepath.Base(path) == "ghost" && (b.statErr != nil || b.info != nil) {
		return b.info, b.statErr
	}
	return b.Backend.Stat(ctx, path)
}

func TestLinkRowGuard_ADiscFolderItCannotCheckStays(t *testing.T) {
	folder := fsops.WalkEntry{IsDir: true}
	link := fsops.WalkEntry{IsSymlink: true}
	for name, tc := range map[string]struct {
		fault faultyFolderWalk
		kept  bool
	}{
		"content walk fails":         {faultyFolderWalk{content: true, startErr: errLstat}, true},
		"walk does not start":        {faultyFolderWalk{startErr: errLstat}, true},
		"folder is gone":             {faultyFolderWalk{startErr: os.ErrNotExist}, false},
		"walk error":                 {faultyFolderWalk{entry: fsops.WalkEntry{Err: errLstat}}, true},
		"entry is gone":              {faultyFolderWalk{entry: fsops.WalkEntry{Err: os.ErrNotExist}}, false},
		"entry without a stat":       {faultyFolderWalk{entry: fsops.WalkEntry{StatErr: errLstat}}, true},
		"entry gone at the stat":     {faultyFolderWalk{entry: fsops.WalkEntry{StatErr: os.ErrNotExist}}, false},
		"inner folder is gone":       {faultyFolderWalk{entry: folder}, false},
		"inner folder lookup fails":  {faultyFolderWalk{entry: folder, statErr: errLstat}, true},
		"inner folder without an ID": {faultyFolderWalk{entry: folder, info: &fsops.LstatInfo{IsDir: true, FileIDErr: errLstat}}, true},
		"link to a file":             {faultyFolderWalk{entry: link, info: &fsops.LstatInfo{FileIDErr: errLstat}}, false},
	} {
		t.Run(name, func(t *testing.T) {
			a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) { writeFile(t, a.link("Movie", "BDMV", "index.bdmv")) })
			tc.fault.Backend, tc.fault.dir = local.NewBackend(), a.link("Movie")
			a.svc.backendPool = fsops.NewPool(linkInstanceGetter{a.instance}, &tc.fault)

			if tc.kept {
				a.requireKept(t, "links/Movie", errLstat.Error())
				return
			}
			require.Equal(t, "deleted: ", a.confirm(t)["links/Movie"])
		})
	}
}

type cancelingWalk struct {
	fsops.Backend
	cancel context.CancelFunc
}

func (b cancelingWalk) WalkDir(context.Context, string, fsops.WalkOptions) (<-chan fsops.WalkEntry, error) {
	b.cancel()
	entries := make(chan fsops.WalkEntry)
	close(entries)
	return entries, nil
}

func TestLinkRowGuard_ACanceledFolderCheckIsNotAnAnswer(t *testing.T) {
	backend := local.NewBackend()
	guard := &linkRowGuard{protected: &protectedPaths{d: backend.Paths(), inUse: &inUseIDs{}}}
	ctx, cancel := context.WithCancel(t.Context())

	_, err := guard.reachesFolderIn(ctx, cancelingWalk{backend, cancel}, t.TempDir())
	require.ErrorIs(t, err, context.Canceled)
}
