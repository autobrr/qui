// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

//go:build !windows

package orphanscan

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
)

var errLstat = errors.New("input/output error")

type aliasFixture struct {
	*linkFixture
	torrents map[int][]qbt.Torrent
	files    map[int]map[string]qbt.TorrentFiles
	listErr  error
}

func newAliasFixture(t *testing.T, opts linkOptions, build func(a *aliasFixture)) *aliasFixture {
	t.Helper()
	a := &aliasFixture{torrents: map[int][]qbt.Torrent{}, files: map[int]map[string]qbt.TorrentFiles{1: {}, 2: {}, 3: {}}}
	opts.peerSavePath = func(string) string { return "" }
	opts.postBuild = func(f *linkFixture) {
		sync := stubSync(f.svc)
		instances := []*models.Instance{
			f.instance,
			{ID: 2, Name: "peer", IsActive: true, HasLocalFilesystemAccess: true},
			{ID: 3, Name: "third", IsActive: true, HasLocalFilesystemAccess: true},
		}
		sync.listInstances = func(context.Context) ([]*models.Instance, error) { return instances, a.listErr }
		sync.getAllTorrents = func(_ context.Context, id int) ([]qbt.Torrent, error) { return a.torrents[id], nil }
		sync.getTorrentFilesBatch = func(_ context.Context, id int, _ []string) (map[string]qbt.TorrentFiles, error) {
			return a.files[id], nil
		}
	}
	a.linkFixture = newLinkFixture(t, opts, func(f *linkFixture) {
		a.linkFixture = f
		a.add(1, hOwned, filepath.Join(f.downloads, "mydata"), qbt.TorrentStatePausedUp, "owned.mkv")
		writeFile(t, filepath.Join(f.downloads, "old.mkv"))
		require.NoError(t, os.MkdirAll(f.links, 0o750))
		require.NoError(t, os.Symlink(f.links, filepath.Join(f.root, "alias")))
		build(a)
	})
	return a
}

func (a *aliasFixture) add(id int, hash, savePath string, state qbt.TorrentState, names ...string) {
	torrent := qbt.Torrent{Hash: hash, SavePath: savePath, State: state}
	if state == qbt.TorrentStateMetaDl {
		torrent.HasMetadata = new(false)
	}
	a.torrents[id] = append(a.torrents[id], torrent)
	for _, name := range names {
		a.files[id][hash] = append(a.files[id][hash], qbt.TorrentFiles{{Name: name, Size: 1}}...)
	}
}

func (a *aliasFixture) alias(parts ...string) string {
	return filepath.Join(append([]string{a.root, "alias"}, parts...)...)
}

func (a *aliasFixture) link(parts ...string) string {
	return filepath.Join(append([]string{a.links}, parts...)...)
}

func (a *aliasFixture) confirm(t *testing.T) map[string]string {
	t.Helper()
	require.NoError(t, a.svc.ConfirmDeletion(t.Context(), 1, a.runID))
	a.svc.WaitForRuns()
	files, err := a.store.ListFiles(t.Context(), a.runID, 1000, 0, "size_desc")
	require.NoError(t, err)
	reasons := make(map[string]string)
	for _, file := range files {
		rel, err := filepath.Rel(a.root, file.FilePath)
		require.NoError(t, err)
		reasons[filepath.ToSlash(rel)] = string(file.Status) + ": " + file.ErrorMessage
	}
	return reasons
}

func (a *aliasFixture) requireKept(t *testing.T, row, reason string) {
	t.Helper()
	reasons := a.confirm(t)
	require.Contains(t, reasons[row], "skipped: ")
	require.Contains(t, reasons[row], reason)
	require.Equal(t, "deleted: ", reasons["downloads/old.mkv"])
	require.NoFileExists(t, filepath.Join(a.downloads, "old.mkv"))
}

type runningTransfer struct {
	instanceID int
	folder     string
}

func (r runningTransfer) RunningFolders(_ context.Context, instanceID int) ([]string, error) {
	if instanceID != r.instanceID {
		return nil, nil
	}
	return []string{r.folder}, nil
}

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

func TestLinkRowGuard_KeepsEveryLinkRowWhileATorrentHasNoFileList(t *testing.T) {
	for _, state := range []qbt.TorrentState{qbt.TorrentStateCheckingUp, qbt.TorrentStateMetaDl} {
		for _, tc := range []struct {
			name, reason string
			id           int
			scanned      func(a *aliasFixture) string
		}{
			{"another instance", `instance "peer" has a torrent`, 2, nil},
			{"another instance the scan read for a link base directory", `instance "peer" has a torrent`, 2, func(a *aliasFixture) string { return a.link("Peer") }},
			{"another instance the scan read for a scan path", `instance "peer" has a torrent`, 2, func(a *aliasFixture) string { return filepath.Join(a.downloads, "peer") }},
			{"the scanned instance", "this instance has a torrent", 1, nil},
		} {
			t.Run(tc.name+" "+string(state), func(t *testing.T) {
				a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) { writeFile(t, a.link("T", "x.mkv")) })
				if tc.scanned != nil {
					a.add(2, hPeerOwned, tc.scanned(a), qbt.TorrentStatePausedUp, "p.mkv")
				}
				a.add(tc.id, hPeer, a.alias("T"), state)

				a.requireKept(t, "links/T/x.mkv", tc.reason)
				require.FileExists(t, a.link("T", "x.mkv"))
			})
		}
	}
}

func TestLinkRowGuard_KeepsEveryLinkRowWhileATransferRuns(t *testing.T) {
	for id, reason := range map[int]string{1: "this instance has a running Transfer", 2: `instance "peer" has a running Transfer`} {
		a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) { writeFile(t, a.link("T", "x.mkv")) })
		a.svc.SetTransfers(runningTransfer{id, a.alias("T")})

		a.requireKept(t, "links/T/x.mkv", reason)
	}
}

func TestLinkRowGuard_KeepsAFileThatOneOfSeveralInstancesUses(t *testing.T) {
	for _, id := range []int{1, 2, 3} {
		a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
			writeFile(t, a.link("T", "x.mkv"))
			writeFile(t, a.link("T", "stray.mkv"))
			writeFile(t, filepath.Join(a.root, "elsewhere", "y.mkv"))
		})
		for other := range 3 {
			if other+1 != id {
				a.add(other+1, hPlain, filepath.Join(a.root, "elsewhere"), qbt.TorrentStatePausedUp, "y.mkv")
			}
		}
		a.add(id, hPeer, a.alias("T"), qbt.TorrentStatePausedUp, "x.mkv")

		a.requireKept(t, "links/T/x.mkv", "")
		require.FileExists(t, a.link("T", "x.mkv"))
		require.NoFileExists(t, a.link("T", "stray.mkv"))
	}
}

func TestLinkRowGuard_KeepsAFolderATorrentReachesButHasNotFilled(t *testing.T) {
	for _, id := range []int{1, 2} {
		t.Run(fmt.Sprintf("instance %d, a disc folder with an incomplete file", id), func(t *testing.T) {
			part := ""
			a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
				part = a.link("Movie", "BDMV", "STREAM", "00001.m2ts.!qB")
				writeFile(t, a.link("Movie", "BDMV", "index.bdmv"))
				writeFile(t, part)
			})
			a.add(id, hPeer, a.alias(), qbt.TorrentStateDownloading, "Movie/BDMV/STREAM/00001.m2ts")

			a.requireKept(t, "links/Movie", linkRowInUse)
			require.FileExists(t, part)
		})

		t.Run(fmt.Sprintf("instance %d, a folder deep in a disc folder", id), func(t *testing.T) {
			part := ""
			a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
				part = a.link("Movie", "BDMV", "STREAM", "00001.m2ts.!qB")
				writeFile(t, a.link("Movie", "BDMV", "index.bdmv"))
				writeFile(t, part)
				require.NoError(t, os.Symlink(filepath.Dir(part), filepath.Join(a.root, "stream")))
			})
			a.add(id, hPeer, filepath.Join(a.root, "stream"), qbt.TorrentStateDownloading, "00001.m2ts")

			a.requireKept(t, "links/Movie", linkRowInUse)
			require.FileExists(t, part)
		})

		t.Run(fmt.Sprintf("instance %d, an abandoned folder", id), func(t *testing.T) {
			a := newAliasFixture(t, linkOptions{abandonedDirs: true}, func(a *aliasFixture) {
				require.NoError(t, os.MkdirAll(a.link("TrackerB"), 0o750))
				require.NoError(t, os.MkdirAll(a.link("Gone"), 0o750))
			})
			a.add(id, hPeer, a.alias("TrackerB"), qbt.TorrentStatePausedDl, "peer.mkv")

			a.requireKept(t, "links/TrackerB", "")
			require.DirExists(t, a.link("TrackerB"))
			require.NoDirExists(t, a.link("Gone"))
		})
	}
}

func TestLinkRowGuard_DeletesADiscFolderNoTorrentUses(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
		writeFile(t, a.link("Movie", "BDMV", "index.bdmv"))
		writeFile(t, a.link("Movie", "BDMV", "STREAM", "00001.m2ts"))
	})
	a.add(2, hPeer, a.alias("T"), qbt.TorrentStatePausedDl, "peer.mkv")

	require.Equal(t, "deleted: ", a.confirm(t)["links/Movie"])
	require.NoDirExists(t, a.link("Movie"))
}

func TestLinkRowGuard_ARowThatBecameASymbolicLink(t *testing.T) {
	for _, used := range []bool{true, false} {
		a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) { writeFile(t, a.link("T", "x.mkv")) })
		target := filepath.Join(a.root, "store", "x.mkv")
		writeFile(t, target)
		require.NoError(t, os.Remove(a.link("T", "x.mkv")))
		require.NoError(t, os.Symlink(target, a.link("T", "x.mkv")))
		if used {
			a.add(2, hPeer, a.alias("T"), qbt.TorrentStatePausedUp, "x.mkv")
			a.requireKept(t, "links/T/x.mkv", linkRowInUse)
			continue
		}
		require.Equal(t, "deleted: ", a.confirm(t)["links/T/x.mkv"])
		require.FileExists(t, target)
	}
}

func TestLinkRowGuard_KeepsALinkOnThePathOfATorrent(t *testing.T) {
	movie := func(t *testing.T, a *aliasFixture) {
		writeFile(t, a.link("Movie", "BDMV", "index.bdmv"))
		writeFile(t, a.link("Movie", "BDMV", "STREAM", "00001.m2ts"))
	}
	for _, tc := range []struct {
		name, reason, savePath, file string
		inDisc, onDisk               bool
	}{
		{"a disc folder that became a link", linkRowInUse, "alias", "Movie/BDMV/STREAM/00001.m2ts", false, true},
		{"a disc folder that became a link, file missing", linkRowInUse, "alias", "Movie/BDMV/STREAM/2.m2ts", false, true},
		{"a disc folder that became a dangling link", errDanglingLink.Error(), "alias", "Movie/BDMV/STREAM/00001.m2ts", false, false},
		{"a link in a disc folder", linkRowInUse, "alias", "Movie/extras/x.mkv", true, true},
		{"a link in a disc folder, reached through another link", linkRowInUse, "hop", "x.mkv", true, true},
		{"a link in a disc folder, file missing", linkRowInUse, "hop", "gone.mkv", true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var link, store string
			a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
				movie(t, a)
				store = filepath.Join(a.root, "store")
				link = a.link("Movie")
				if tc.inDisc {
					link = a.link("Movie", "extras")
					writeFile(t, filepath.Join(store, "x.mkv"))
					require.NoError(t, os.Symlink(store, link))
				}
				require.NoError(t, os.Symlink(link, filepath.Join(a.root, "hop")))
			})
			if !tc.inDisc {
				require.NoError(t, os.Rename(link, store))
				require.NoError(t, os.Symlink(store, link))
			}
			if !tc.onDisk {
				require.NoError(t, os.RemoveAll(store))
			}
			a.add(2, hPeer, filepath.Join(a.root, tc.savePath), qbt.TorrentStatePausedUp, tc.file)

			a.requireKept(t, "links/Movie", tc.reason)
			_, err := os.Lstat(link)
			require.NoError(t, err)
		})
	}
}

func TestLinkRowGuard_TheScanSaysThatADeletionKeepsTheLinkRows(t *testing.T) {
	for _, withRows := range []bool{true, false} {
		a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
			if withRows {
				writeFile(t, a.link("T", "x.mkv"))
			}
			a.add(1, hPeer, filepath.Join(a.root, "elsewhere"), qbt.TorrentStateMetaDl)
		})
		run := a.run(t)
		require.False(t, run.Partial)
		if withRows {
			require.Contains(t, run.ErrorMessage, "a deletion keeps the rows from link base directories")
			require.Contains(t, run.ErrorMessage, filepath.Join(a.root, "elsewhere"))
			continue
		}
		require.Empty(t, run.ErrorMessage)
	}
}

func TestLinkRowGuard_TheScanNamesARunningTransfer(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) { writeFile(t, a.link("T", "x.mkv")) })
	a.confirm(t)
	writeFile(t, a.link("T", "x.mkv"))
	a.svc.SetTransfers(runningTransfer{1, filepath.Join(a.root, "elsewhere")})
	a.runID = a.scan(t, false)

	require.Contains(t, a.run(t).ErrorMessage, "has a running Transfer, a deletion keeps the rows")
}

func TestLinkRowGuard_ARowItCannotLookUpStays(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) { writeFile(t, a.link("T", "x.mkv")) })
	a.svc.backendPool = fsops.NewPool(linkInstanceGetter{a.instance}, &failingLstat{Backend: local.NewBackend(), path: a.link("T", "x.mkv"), left: 1})
	a.add(2, hPeer, a.alias("T"), qbt.TorrentStatePausedUp, "x.mkv")

	a.requireKept(t, "links/T/x.mkv", errLstat.Error())
	require.FileExists(t, a.link("T", "x.mkv"))
}

func TestLinkRowGuard_ATorrentPathQuiMayNotLookUpKeepsEveryLinkRow(t *testing.T) {
	for name, tc := range map[string]struct {
		id     int
		shared bool
	}{"another instance": {2, false}, "another instance the scan read": {2, true}, "the scanned instance": {1, false}} {
		t.Run(name, func(t *testing.T) {
			a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) { writeFile(t, a.link("T", "x.mkv")) })
			locked := filepath.Join(a.root, "locked")
			require.NoError(t, os.MkdirAll(locked, 0o750))
			require.NoError(t, os.Symlink(a.links, filepath.Join(locked, "links")))
			require.NoError(t, os.Chmod(locked, 0))
			t.Cleanup(func() { _ = os.Chmod(locked, 0o750) })
			if _, err := os.ReadDir(locked); err == nil {
				t.Skip("this user reads a folder without permission")
			}
			if tc.shared {
				a.add(2, hPeerOwned, a.link("Peer"), qbt.TorrentStatePausedUp, "p.mkv")
			}
			a.add(tc.id, hPeer, filepath.Join(locked, "links", "T"), qbt.TorrentStatePausedUp, "x.mkv")

			a.requireKept(t, "links/T/x.mkv", "could not check which files torrents use")
			require.FileExists(t, a.link("T", "x.mkv"))
		})
	}
}

func TestLinkRowGuard_KeepsEveryLinkRowWhenItCannotListTheInstances(t *testing.T) {
	a := newAliasFixture(t, linkOptions{abandonedDirs: true}, func(a *aliasFixture) {
		writeFile(t, a.link("x.mkv"))
		require.NoError(t, os.MkdirAll(a.link("Gone"), 0o750))
	})
	backend := local.NewBackend()
	rows, err := a.store.GetFilesForDeletion(t.Context(), a.runID)
	require.NoError(t, err)
	a.listErr = errPeerFiles

	guard := a.svc.newLinkRowGuard(t.Context(), a.instance, backend, &buildFileMapResult{}, rows)
	for _, row := range rows {
		reason := guard.keeps(t.Context(), backend, row)
		if row.LinkBaseDirOnly {
			require.Contains(t, reason, errPeerFiles.Error())
			continue
		}
		require.Empty(t, reason)
	}
}

func TestLinkRowGuard_ReadsNoInstanceForADeletionWithoutLinkRows(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(*aliasFixture) {})
	rows, err := a.store.GetFilesForDeletion(t.Context(), a.runID)
	require.NoError(t, err)
	require.Len(t, rows, 1)
	a.listErr = errPeerFiles

	require.Nil(t, a.svc.newLinkRowGuard(t.Context(), a.instance, local.NewBackend(), &buildFileMapResult{}, rows))
}

func TestLinkBaseDirs_AnEmptyLinkBaseDirectoryReachedThroughALinkIsNotAnAbandonedFolder(t *testing.T) {
	base := ""
	opts := linkOptions{abandonedDirs: true, baseDirs: func(root string) string { return filepath.Join(root, "dl", "base") }}
	a := newAliasFixture(t, opts, func(a *aliasFixture) {
		base = filepath.Join(a.downloads, "base")
		require.NoError(t, os.MkdirAll(base, 0o750))
		require.NoError(t, os.Symlink(a.downloads, filepath.Join(a.root, "dl")))
	})

	a.requireKept(t, "downloads/base", "link base directory")
	require.DirExists(t, base)
}

func TestLinkBaseDirs_DeletionKeepsADiscFolderThatHoldsALinkBaseDirectoryBelowALink(t *testing.T) {
	for _, second := range []bool{false, true} {
		var movie string
		f := newLinkFixture(t, linkOptions{}, func(f *linkFixture) {
			movie = filepath.Join(f.downloads, "Movie")
			writeFile(t, filepath.Join(movie, "BDMV", "index.bdmv"))
		})
		alias := filepath.Join(f.root, "zalias")
		require.NoError(t, os.Symlink(movie, alias))
		f.instance.HardlinkBaseDir = filepath.Join(alias, "links")
		if second {
			f.instance.HardlinkBaseDir = f.links + "," + f.instance.HardlinkBaseDir
		}

		require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
		f.svc.WaitForRuns()
		require.DirExists(t, movie)
	}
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
	folder := fsops.WalkEntry{LstatInfo: fsops.LstatInfo{IsDir: true}}
	link := fsops.WalkEntry{LstatInfo: fsops.LstatInfo{IsSymlink: true}}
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

func TestLinkRowGuard_DeletesAHardlinkOfAFileATorrentUsesElsewhere(t *testing.T) {
	seed := ""
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
		seed = filepath.Join(a.root, "seed", "x.mkv")
		writeFile(t, a.link("T", "x.mkv"))
		require.NoError(t, os.MkdirAll(filepath.Dir(seed), 0o750))
		require.NoError(t, os.Link(a.link("T", "x.mkv"), seed))
	})
	a.add(2, hPeer, filepath.Dir(seed), qbt.TorrentStatePausedUp, "x.mkv")

	require.Equal(t, "deleted: ", a.confirm(t)["links/T/x.mkv"])
	require.FileExists(t, seed)
}
