// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

//go:build !windows

package orphanscan

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

type aliasFixture struct {
	*linkFixture
	torrents map[int][]qbt.Torrent
	files    map[int]map[string]qbt.TorrentFiles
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
		sync.listInstances = func(context.Context) ([]*models.Instance, error) { return instances, nil }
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

func deny(t *testing.T, dir string) {
	t.Helper()
	require.NoError(t, os.Chmod(dir, 0))
	t.Cleanup(func() { _ = os.Chmod(dir, 0o750) })
	if _, err := os.ReadDir(dir); err == nil {
		t.Skip("this user reads a folder without permission")
	}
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

func TestLinkBaseDirs_AnUnreadableDirectoryIsAWarningNotAPartialScan(t *testing.T) {
	for _, tc := range []struct {
		name       string
		unreadable func(links string) string
		mode       os.FileMode
	}{
		{"the link base directory", func(links string) string { return links }, 0},
		{"a folder below it", func(links string) string { return filepath.Join(links, "TrackerA") }, 0},
		{"a folder whose files cannot be looked up", func(links string) string { return filepath.Join(links, "TrackerA") }, 0o400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var normal, linked, locked string
			twoDirs := func(root string) string { return filepath.Join(root, "links") + "," + filepath.Join(root, "links2") }
			f := newLinkFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 100, baseDirs: twoDirs}, func(f *linkFixture) {
				writeFile(t, filepath.Join(f.root, "links2", "z.mkv"))
				normal = filepath.Join(f.downloads, "old.mkv")
				linked = filepath.Join(f.links, "x.mkv")
				writeFile(t, normal)
				writeFile(t, linked)
				writeFile(t, filepath.Join(f.links, "TrackerA", "y.mkv"))
				locked = tc.unreadable(f.links)
				require.NoError(t, os.Chmod(locked, tc.mode))
				t.Cleanup(func() { _ = os.Chmod(locked, 0o750) })
				if _, err := os.Lstat(filepath.Join(f.links, "TrackerA", "y.mkv")); err == nil {
					t.Skip("this user reads a folder without read permission")
				}
			})

			run := f.run(t)
			require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
			require.False(t, run.Partial)
			require.True(t, run.IdentityComplete)
			require.Contains(t, run.ErrorMessage, f.links)
			if locked != f.links {
				require.Contains(t, run.ErrorMessage, "The first path is "+locked)
			}
			require.Equal(t, 1, run.FilesDeleted)
			require.NoFileExists(t, normal)
			require.NoError(t, os.Chmod(locked, 0o750))
			require.FileExists(t, linked)
			require.Equal(t, []linkRow{
				{path: "downloads/old.mkv", status: models.OrphanScanFileStatusDeleted},
				{path: "links2/z.mkv", only: true, status: models.OrphanScanFileStatusKept},
			}, f.rows(t))
		})
	}
}

func TestLinkBaseDirs_WalksALinkBaseDirectoryThatAScanPathReachesOnlyThroughALink(t *testing.T) {
	for _, tc := range []struct {
		name string
		save string
		link string
	}{
		{"the scan path is the link", "sym", "sym"},
		{"a link inside the scan path", "data", "data/sym"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			opts := linkOptions{
				noTorrents: true, noDefaultSavePath: true,
				baseDirs: func(root string) string { return filepath.Join(root, filepath.FromSlash(tc.link), "links") },
			}
			f := newLinkFixture(t, opts, func(f *linkFixture) {
				target := filepath.Join(f.root, "real")
				writeFile(t, filepath.Join(target, "links", "x.mkv"))
				link := filepath.Join(f.root, filepath.FromSlash(tc.link))
				require.NoError(t, os.MkdirAll(filepath.Dir(link), 0o750))
				require.NoError(t, os.Symlink(target, link))
				f.extra = []qbt.Torrent{{Hash: hPlain, SavePath: filepath.Join(f.root, filepath.FromSlash(tc.save)), State: qbt.TorrentStatePausedUp}}
			})

			require.Equal(t, []linkRow{{path: tc.link + "/links/x.mkv", only: true, status: models.OrphanScanFileStatusPending}}, f.rows(t))
		})
	}
}

func TestLinkBaseDirs_AnInstanceThatSharesOnlyALinkBaseDirectoryLeavesTheScanPathsAlone(t *testing.T) {
	lock := func(t *testing.T, a *aliasFixture) string {
		locked := a.link("TrackerB", "locked")
		writeFile(t, filepath.Join(locked, "peer", "peer.mkv"))
		deny(t, locked)
		return filepath.Join(locked, "peer")
	}
	for name, add := range map[string]func(t *testing.T, a *aliasFixture){
		"a path qui may not look up": func(t *testing.T, a *aliasFixture) {
			a.add(2, hPeer, lock(t, a), qbt.TorrentStatePausedUp, "peer.mkv")
		},
		"a torrent without a file list": func(_ *testing.T, a *aliasFixture) {
			a.add(2, hPeer, a.link("TrackerB"), qbt.TorrentStateCheckingUp)
		},
	} {
		t.Run(name, func(t *testing.T) {
			a := newAliasFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 100, abandonedDirs: true}, func(a *aliasFixture) {
				require.NoError(t, os.MkdirAll(filepath.Join(a.downloads, "Gone"), 0o750))
				add(t, a)
			})

			run := a.run(t)
			require.False(t, run.Partial, run.ErrorMessage)
			require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
			require.NoFileExists(t, filepath.Join(a.downloads, "old.mkv"))
			require.NoDirExists(t, filepath.Join(a.downloads, "Gone"))
		})
	}
}

func TestLinkBaseDirs_AnEmptyFolderBelowOneNeverMakesAScanPartial(t *testing.T) {
	a := newAliasFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 100, abandonedDirs: true}, func(a *aliasFixture) {
		require.NoError(t, os.Mkdir(a.link("Gone"), 0o750))
		private := filepath.Join(a.root, "private")
		writeFile(t, filepath.Join(private, "in", "a.mkv"))
		require.NoError(t, os.Symlink(filepath.Join(private, "in"), filepath.Join(a.downloads, "mydata", "T")))
		a.add(1, hPlain, filepath.Join(a.downloads, "mydata"), qbt.TorrentStatePausedUp, "T/a.mkv")
		deny(t, private)
	})

	run := a.run(t)
	require.False(t, run.Partial, run.ErrorMessage)
	require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
	require.NoFileExists(t, filepath.Join(a.downloads, "old.mkv"))
}

func TestLinkBaseDirs_AScanSkipsALinkBaseDirectoryThatATransferFills(t *testing.T) {
	for _, id := range []int{1, 2} {
		opts := linkOptions{beforeScan: func(f *linkFixture) { f.svc.SetTransfers(runningTransfer{id, f.links}) }}
		a := newAliasFixture(t, opts, func(a *aliasFixture) {
			writeFile(t, a.link("Peer", "peer.mkv"))
			writeFile(t, a.link("x.mkv"))
			a.add(2, hPeer, a.link("Peer"), qbt.TorrentStatePausedUp, "peer.mkv")
		})

		require.Equal(t, []linkRow{{path: "downloads/old.mkv", status: models.OrphanScanFileStatusPending}}, a.rows(t))
		require.False(t, a.run(t).Partial)
	}
}

func TestLinkPeers_AScanSkipsThePendingFoldersOfAll(t *testing.T) {
	for first, state := range map[int]qbt.TorrentState{2: qbt.TorrentStateCheckingUp, 3: qbt.TorrentStateMetaDl} {
		second := 5 - first
		a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
			writeFile(t, a.link("A", "a.mkv"))
			writeFile(t, a.link("B", "b.mkv"))
			writeFile(t, a.link("stray.mkv"))
			a.add(first, hPeer, a.link("A"), state)
			a.add(second, hOther, a.link("B"), qbt.TorrentStatePausedUp, "b.mkv")
		})
		require.Equal(t, []linkRow{oldRow, {path: "links/stray.mkv", only: true, status: models.OrphanScanFileStatusPending}}, a.rows(t))
		require.Contains(t, a.run(t).ErrorMessage, "has a torrent in "+a.link("A"))
	}
}

var oldRow = linkRow{path: "downloads/old.mkv", status: models.OrphanScanFileStatusPending}

func TestLinkPeers_AScanProtectsTheFilesOfAll(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
		writeFile(t, a.link("A", "a.mkv"))
		writeFile(t, a.link("B", "b.mkv"))
		a.add(2, hPlain, a.downloads, qbt.TorrentStatePausedUp, "elsewhere.mkv")
		a.add(2, hPeer, a.link("A"), qbt.TorrentStatePausedUp, "a.mkv")
		a.add(3, hOther, a.link("B"), qbt.TorrentStatePausedUp, "b.mkv")
	})
	require.Equal(t, []linkRow{oldRow}, a.rows(t))
}

func TestLinkPeers_AScanSkipsTheFolderOfARunningTransfer(t *testing.T) {
	a := newAliasFixture(t, linkOptions{beforeScan: func(f *linkFixture) { f.svc.SetTransfers(runningTransfer{2, filepath.Join(f.links, "T")}) }}, func(a *aliasFixture) {
		writeFile(t, a.link("T", "x.mkv"))
		writeFile(t, a.link("stray.mkv"))
		a.add(2, hPeer, a.link("Peer"), qbt.TorrentStatePausedUp, "peer.mkv")
	})
	require.Equal(t, []linkRow{oldRow, {path: "links/stray.mkv", only: true, status: models.OrphanScanFileStatusPending}}, a.rows(t))
	require.Contains(t, a.run(t).ErrorMessage, "has a running Transfer, a deletion keeps")
}
