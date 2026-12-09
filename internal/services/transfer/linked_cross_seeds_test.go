// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/services/filesmanager"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func copyOf(t *testing.T, s show, pieceLength int64) (data []byte, hash string) {
	t.Helper()
	return qbtstub.NewContentTorrent(t, showName, pieceLength,
		qbtstub.ContentFile{Path: episode1, Data: s.files[episode1]},
		qbtstub.ContentFile{Path: episode2, Data: s.files[episode2]})
}

func symlinkOrSkip(t *testing.T, target, link string) {
	t.Helper()
	err := os.Symlink(target, link)
	if runtime.GOOS == "windows" && errors.Is(err, syscall.Errno(1314)) {
		t.Skip("this Windows user cannot create a symlink")
	}
	require.NoError(t, err)
}

func (d *disk) Stat(ctx context.Context, path string) (*fsops.LstatInfo, error) {
	info, err := d.Backend.Stat(ctx, path)
	if err == nil && d.noIdentity != "" && filepath.Clean(path) == filepath.Clean(d.noIdentity) {
		info.FileIDErr = errors.New("no file identity")
	}
	return info, err
}

var linkedLine = map[int]string{
	1: `1 cross-seed stays on seedbox, because "Move its cross-seeds too" is off. It keeps its own files through hardlinks.`,
	2: `2 cross-seeds stay on seedbox, because "Move its cross-seeds too" is off. They keep their own files through hardlinks.`,
}

func TestTransferRemovesTheFilesOfATorrentWhoseLinkedCrossSeedStays(t *testing.T) {
	const sameFolder = "qui does not remove these files when that torrent leaves. A cross-seed on hardlinks or reflinks has its own files and avoids this."
	const unchecked = "qui cannot check the folder of a torrent that reads them"
	for _, tc := range []struct {
		name         string
		other        func(r *rig, pack show) string
		noCopy       bool
		removes      bool
		log          string
		linkedAtPlan int
	}{
		{name: "a hardlinked cross-seed in another folder", removes: true,
			log: "Removed the torrent and its files from seedbox. 1 torrent that reads the same data stays there with its own files."},
		{name: "a hardlinked cross-seed in a folder whose path differs only in case", removes: true, other: func(r *rig, pack show) string {
			folder := strings.ToLower(r.srcDir)
			if _, err := os.Stat(folder); folder == r.srcDir || err == nil {
				r.t.Skip("this disk does not tell the case of a path apart")
			}
			created := folder
			for parent := filepath.Dir(created); parent != created; parent = filepath.Dir(created) {
				if _, err := os.Stat(parent); err == nil {
					break
				}
				created = parent
			}
			r.t.Cleanup(func() { _ = os.RemoveAll(created) })
			require.NoError(r.t, os.MkdirAll(filepath.Join(folder, showName), 0o755))
			for name := range pack.files {
				require.NoError(r.t, os.Link(filepath.Join(r.srcDir, showName, name), filepath.Join(folder, showName, name)))
			}
			data, hash := copyOf(r.t, pack, 8)
			r.src.Seed(data, pathOn(r.srcSide, folder))
			return hash
		}, log: "Removed the torrent and its files from seedbox. 2 torrents that read the same data stay there with their own files."},
		{name: "a cross-seed at the same path", other: func(r *rig, s show) string { return r.seedEpisode(s) },
			log: "kept its files, because a torrent in the same folder reads them: 70 B stay in use.\n" + sameFolder},
		{name: "a cross-seed in a folder above a file of the torrent", other: func(r *rig, pack show) string {
			data, hash := copyOf(r.t, pack, 64)
			r.src.Seed(data, r.srcPath())
			return hash
		}, log: "kept its files, because a torrent in the same folder reads them"},
		{name: "a cross-seed on hardlinks, saved in a folder above the save path of the torrent", other: func(r *rig, pack show) string {
			above := filepath.Dir(r.srcDir)
			require.NoError(r.t, os.MkdirAll(filepath.Join(above, showName), 0o755))
			for name := range pack.files {
				require.NoError(r.t, os.Link(filepath.Join(r.srcDir, showName, name), filepath.Join(above, showName, name)))
			}
			data, hash := copyOf(r.t, pack, 8)
			r.src.Seed(data, pathOn(r.srcSide, above))
			return hash
		}, log: "kept its files, because a torrent in the same folder reads them", linkedAtPlan: 2},
		{name: "a cross-seed whose save path is a symlink to the folder of the torrent", other: func(r *rig, pack show) string {
			symlinkOrSkip(r.t, r.srcDir, filepath.Join(r.srcDir, "alias"))
			data, hash := copyOf(r.t, pack, 64)
			r.src.Seed(data, r.srcPath("alias"))
			return hash
		}, log: "kept its files, because a torrent in the same folder reads them", linkedAtPlan: 2},
		{name: "a cross-seed in another folder that reaches a file through a symlink below its save path", other: func(r *rig, pack show) string {
			require.NoError(r.t, os.MkdirAll(filepath.Join(r.srcDir, "other"), 0o755))
			symlinkOrSkip(r.t, filepath.Join(r.srcDir, showName), filepath.Join(r.srcDir, "other", showName))
			data, hash := copyOf(r.t, pack, 8)
			r.src.Seed(data, r.srcPath("other"))
			return hash
		}, log: "kept its files, because a torrent in the same folder reads them", linkedAtPlan: 2},
		{name: "a cross-seed in another folder with a hardlink and a file that is a symlink to a file of the torrent", other: func(r *rig, pack show) string {
			mixed := filepath.Join(r.srcDir, "mixed", showName)
			require.NoError(r.t, os.MkdirAll(mixed, 0o755))
			require.NoError(r.t, os.Link(filepath.Join(r.srcDir, showName, episode1), filepath.Join(mixed, episode1)))
			symlinkOrSkip(r.t, filepath.Join(r.srcDir, showName, episode2), filepath.Join(mixed, episode2))
			data, hash := copyOf(r.t, pack, 8)
			r.src.Seed(data, r.srcPath("mixed"))
			return hash
		}, log: "kept its files, because " + unchecked, linkedAtPlan: 2},
		{name: "a cross-seed in another folder with a file that qBittorrent lists under a name that is not on the disk", other: func(r *rig, pack show) string {
			renamed := filepath.Join(r.srcDir, "renamed", showName)
			require.NoError(r.t, os.MkdirAll(renamed, 0o755))
			require.NoError(r.t, os.Link(filepath.Join(r.srcDir, showName, episode1), filepath.Join(renamed, episode1)))
			symlinkOrSkip(r.t, filepath.Join(r.srcDir, showName, episode2), filepath.Join(renamed, "renamed-"+episode2))
			data, _ := copyOf(r.t, pack, 8)
			r.src.Seed(data, r.srcPath("renamed"))
			return ""
		}, log: "kept its files, because " + unchecked, linkedAtPlan: 2},
		{name: "a folder whose identity qui cannot read", other: func(r *rig, _ show) string {
			r.disk.noIdentity = filepath.Join(r.srcDir, "links")
			return ""
		}, log: "kept its files, because " + unchecked},
		{name: "the way No copy", noCopy: true, log: "kept its files, because homelab reads the same files"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRigOn(t, onDisk, onDisk)
			pack := newShow(t, showName)
			r.seed(pack)
			links, linked := r.seedHardlinkedCrossSeed(pack)
			var other string
			if tc.other != nil {
				other = tc.other(r, pack)
			}
			req := r.request(pack)
			req.LeaveCrossSeeds = true
			if tc.noCopy {
				r.dst.AddCategory("tv", r.srcDir)
				req.Placement.Category = transfer.Given("tv")
			}

			preview, err := r.svc.Preview(t.Context(), req)
			require.NoError(t, err)
			left := len(preview.Left) - preview.LeftAtPath

			record := r.run(req)

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Contains(t, logOf(record), tc.log)
			require.Equal(t, max(tc.linkedAtPlan, 1), left, "the plan counts the cross-seeds that read the files through hardlinks")
			require.Contains(t, logOf(record), linkedLine[left])
			require.False(t, r.src.Has(pack.hash))
			require.True(t, r.seeding(r.source.ID, linked))
			if other != "" {
				require.True(t, r.seeding(r.source.ID, other))
			}
			require.Equal(t, contents(pack, showName), tree(t, links), "the linked cross-seed keeps its own files")
			if tc.removes {
				_, err := os.Stat(filepath.Join(r.srcDir, showName))
				require.ErrorIs(t, err, os.ErrNotExist, "the folder of the torrent goes too")
				return
			}
			require.Equal(t, contents(pack, showName), prefixed(showName, tree(t, filepath.Join(r.srcDir, showName))))
		})
	}
}

func prefixed(folder string, files map[string]string) map[string]string {
	out := make(map[string]string, len(files))
	for name, data := range files {
		out[folder+"/"+name] = data
	}
	return out
}

func TestTheRemovalOfTheFilesOfATorrentWhoseLinkedCrossSeedStaysReadsNoFileListAgain(t *testing.T) {
	for _, tc := range []struct {
		name      string
		crossSeed bool
		samePath  bool
		files     int
	}{
		{name: "a torrent alone", files: 4},
		{name: "a torrent whose hardlinked cross-seed stays", crossSeed: true, files: 5},
		{name: "a torrent whose cross-seed at the same path stays", samePath: true, files: 4},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRigOn(t, onDisk, onDisk)
			r.sync.SetFilesManager(filesmanager.NewService(r.db))
			pack := newShow(t, showName)
			r.seed(pack)
			if tc.crossSeed {
				r.seedHardlinkedCrossSeed(pack)
			}
			if tc.samePath {
				r.seedEpisode(pack)
			}
			req := r.request(pack)
			req.LeaveCrossSeeds = true
			r.readBoth()
			before := r.readsOfQBittorrent()

			record := r.run(req)

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			_, err := os.Stat(filepath.Join(r.srcDir, showName))
			if tc.samePath {
				require.NoError(t, err, "a cross-seed at the same path keeps every file")
			} else {
				require.ErrorIs(t, err, os.ErrNotExist)
			}
			got := r.since(before)
			require.Equal(t, map[string]int{"torrents/export": 2, "torrents/files": tc.files},
				map[string]int{"torrents/export": got.source["torrents/export"], "torrents/files": got.source["torrents/files"]},
				"the folder check reads the file list of the cross-seed from qui's cache, and the check for a move or a rename on the source reads the files of the torrent fresh, as each removal of files does")
			require.Equal(t, 1, got.target["torrents/files"])
		})
	}
}
