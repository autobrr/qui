// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

//go:build !windows

package orphanscan

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
)

func deny(t *testing.T, dir string) {
	t.Helper()
	require.NoError(t, os.Chmod(dir, 0))
	t.Cleanup(func() { _ = os.Chmod(dir, 0o750) })
	if _, err := os.ReadDir(dir); err == nil {
		t.Skip("this user reads a folder without permission")
	}
}

func ownTorrentThroughAPrivateFolder(t *testing.T, a *aliasFixture) string {
	t.Helper()
	private := filepath.Join(a.root, "private")
	writeFile(t, filepath.Join(private, "in", "a.mkv"))
	require.NoError(t, os.Symlink(filepath.Join(private, "in"), filepath.Join(a.downloads, "mydata", "T")))
	a.add(1, hPlain, filepath.Join(a.downloads, "mydata"), qbt.TorrentStatePausedUp, "T/a.mkv")
	return private
}

func TestLinkBaseDirs_AutoCleanupOfTheScanPathsIgnoresTheLinkBaseDirectories(t *testing.T) {
	ignoreLinks := func(root string) []string { return []string{filepath.Join(root, "links")} }
	for name, tc := range map[string]struct {
		opts     linkOptions
		transfer func(a *aliasFixture) string
		build    func(t *testing.T, a *aliasFixture)
	}{
		"a Transfer of another instance into a folder with a private folder": {
			transfer: func(a *aliasFixture) string { return a.link("Peer") },
			build: func(t *testing.T, a *aliasFixture) {
				require.NoError(t, os.MkdirAll(a.link("Peer", "private"), 0o750))
				deny(t, a.link("Peer", "private"))
			},
		},
		"a Transfer of another instance into a scan path": {
			transfer: func(a *aliasFixture) string { return a.downloads },
			build:    func(*testing.T, *aliasFixture) {},
		},
		"an ignored link base directory with a private folder": {
			opts: linkOptions{ignorePaths: ignoreLinks},
			build: func(t *testing.T, a *aliasFixture) {
				require.NoError(t, os.Mkdir(a.link("private"), 0o750))
				deny(t, a.link("private"))
			},
		},
		"another instance goes through a link to a private folder": {
			build: func(t *testing.T, a *aliasFixture) {
				store := filepath.Join(a.root, "store")
				writeFile(t, filepath.Join(store, "other.mkv"))
				writeFile(t, filepath.Join(a.downloads, "Peer", "shared.mkv"))
				require.NoError(t, os.Symlink(store, a.link("store")))
				deny(t, store)
				a.add(2, hPeerOwned, filepath.Join(a.downloads, "Peer"), qbt.TorrentStatePausedUp, "shared.mkv")
				a.add(2, hOther, a.link("store"), qbt.TorrentStatePausedUp, "other.mkv")
			},
		},
		"an empty folder below a link base directory and a private path of an own torrent": {
			opts: linkOptions{abandonedDirs: true},
			build: func(t *testing.T, a *aliasFixture) {
				require.NoError(t, os.Mkdir(a.link("Gone"), 0o750))
				deny(t, ownTorrentThroughAPrivateFolder(t, a))
			},
		},
	} {
		t.Run(name, func(t *testing.T) {
			tc.opts.scheduled, tc.opts.autoCleanupMaxFiles = true, 100
			tc.opts.beforeScan = func(f *linkFixture) {
				if tc.transfer != nil {
					f.svc.SetTransfers(runningTransfer{2, tc.transfer(&aliasFixture{linkFixture: f})})
				}
			}
			a := newAliasFixture(t, tc.opts, func(a *aliasFixture) {
				writeFile(t, a.link("Peer", "peer.mkv"))
				a.add(2, hPeer, a.link("Peer"), qbt.TorrentStatePausedUp, "peer.mkv")
				tc.build(t, a)
			})

			run := a.run(t)
			require.False(t, run.Partial, run.ErrorMessage)
			require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status, run.ErrorMessage)
			require.NoFileExists(t, filepath.Join(a.downloads, "old.mkv"))
			require.FileExists(t, a.link("Peer", "peer.mkv"))
		})
	}
}

func TestLinkBaseDirs_APathDeniedAfterTheScanKeepsOnlyTheLinkRows(t *testing.T) {
	private := ""
	a := newAliasFixture(t, linkOptions{abandonedDirs: true}, func(a *aliasFixture) {
		require.NoError(t, os.Mkdir(a.link("Gone"), 0o750))
		private = ownTorrentThroughAPrivateFolder(t, a)
	})
	deny(t, private)

	a.requireKept(t, "links/Gone", "could not check which files torrents use")
	require.DirExists(t, a.link("Gone"))
}

func TestLinkBaseDirs_ALinkBaseDirectoryInADiscFolderDoesNotSplitIt(t *testing.T) {
	opts := linkOptions{scheduled: true, autoCleanupMaxFiles: 100, baseDirs: func(root string) string {
		return filepath.Join(root, "downloads", "Movie", "BDMV", "links")
	}}
	a := newAliasFixture(t, opts, func(a *aliasFixture) {
		writeFile(t, filepath.Join(a.downloads, "Movie", "BDMV", "index.bdmv"))
		writeFile(t, filepath.Join(a.downloads, "Movie", "BDMV", "STREAM", "00001.m2ts"))
		a.add(1, hPlain, a.downloads, qbt.TorrentStatePausedUp, "Movie/BDMV/index.bdmv")
	})

	require.Equal(t, []linkRow{{path: "downloads/old.mkv", status: models.OrphanScanFileStatusDeleted}}, a.rows(t))
	require.FileExists(t, filepath.Join(a.downloads, "Movie", "BDMV", "STREAM", "00001.m2ts"))
}

func TestLinkBaseDirs_AFileThatAScanPathAlsoListsHasOneRow(t *testing.T) {
	opts := linkOptions{abandonedDirs: true, baseDirs: func(root string) string { return filepath.Join(root, "dl", "links") }}
	a := newAliasFixture(t, opts, func(a *aliasFixture) {
		kept := filepath.Join(a.downloads, "links", "kept.mkv")
		writeFile(t, kept)
		require.NoError(t, os.Link(kept, filepath.Join(a.root, "library.mkv")))
		require.NoError(t, os.Mkdir(filepath.Join(a.downloads, "links", "Gone"), 0o750))
		require.NoError(t, os.Symlink(a.downloads, filepath.Join(a.root, "dl")))
	})

	require.Equal(t, []linkRow{
		{path: "downloads/links/Gone", status: models.OrphanScanFileStatusPending},
		{path: "downloads/links/kept.mkv", status: models.OrphanScanFileStatusPending},
		{path: "downloads/old.mkv", status: models.OrphanScanFileStatusPending},
	}, a.rows(t))
}

func TestLinkBaseDirs_TwoLinksOfOneFileInDifferentFoldersKeepTheirRows(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
		require.NoError(t, os.Link(filepath.Join(a.downloads, "old.mkv"), a.link("old.mkv")))
	})

	require.Equal(t, []linkRow{
		{path: "downloads/old.mkv", status: models.OrphanScanFileStatusPending},
		{path: "links/old.mkv", only: true, status: models.OrphanScanFileStatusPending},
	}, a.rows(t))
}

func TestLinkBaseDirs_AFailedWriteOfTheKeptRowsFailsOnlyARunThatHasThem(t *testing.T) {
	for _, withRows := range []bool{true, false} {
		opts := linkOptions{scheduled: true, autoCleanupMaxFiles: 100, failSQL: `CREATE TRIGGER reject BEFORE UPDATE OF files_kept ON orphan_scan_runs
			BEGIN SELECT RAISE(ABORT, 'write failed'); END`}
		f := newLinkFixture(t, opts, func(f *linkFixture) {
			writeFile(t, filepath.Join(f.downloads, "old.mkv"))
			if withRows {
				writeFile(t, filepath.Join(f.links, "x.mkv"))
			}
		})
		if withRows {
			require.Equal(t, models.OrphanScanRunStatusFailed, f.run(t).Status)
			continue
		}
		require.Equal(t, models.OrphanScanRunStatusCompleted, f.run(t).Status)
		require.NoFileExists(t, filepath.Join(f.downloads, "old.mkv"))
	}
}

func TestLinkBaseDirs_AFailedWriteOfTheDirectoriesLeavesOutTheirRowsAndDiscFolders(t *testing.T) {
	deleted := func(path string) linkRow {
		return linkRow{path: "downloads/" + path, status: models.OrphanScanFileStatusDeleted}
	}
	for _, exists := range []bool{true, false} {
		opts := linkOptions{scheduled: true, autoCleanupMaxFiles: 100, abandonedDirs: true, failSQL: `CREATE TRIGGER reject BEFORE UPDATE OF link_base_dirs ON orphan_scan_runs
			BEGIN SELECT RAISE(ABORT, 'write failed'); END`}
		f := newLinkFixture(t, opts, func(f *linkFixture) {
			writeFile(t, filepath.Join(f.downloads, "old.mkv"))
			writeFile(t, filepath.Join(f.downloads, "Movie", "BDMV", "index.bdmv"))
			if exists {
				writeFile(t, filepath.Join(f.links, "x.mkv"))
				require.NoError(t, os.Mkdir(filepath.Join(f.links, "Gone"), 0o750))
			}
		})
		run := f.run(t)
		require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status)
		require.False(t, run.Partial)
		require.Equal(t, exists, strings.Contains(run.ErrorMessage, "lists nothing from them and no Blu-ray or DVD folders: "))
		want := []linkRow{deleted("old.mkv")}
		if !exists {
			want = []linkRow{deleted("Movie"), deleted("old.mkv")}
		}
		require.Equal(t, want, f.rows(t))
	}
}

func TestLinkBaseDirs_AWalkWithoutAResultLeavesTheScanPathRowsAlone(t *testing.T) {
	base := func(root string) string { return filepath.Join(root, "downloads", "Movie", "BDMV", "in", "base") }
	for _, tc := range []struct{ target, file string }{{"downloads/Movie/BDMV/STREAM", "00001.m2ts"}, {"elsewhere", "kept.mkv"}} {
		for _, lost := range []bool{true, false} {
			opts := linkOptions{baseDirs: base, aliases: func(root string) []string {
				return []string{filepath.Join(root, "downloads", "z1.mkv"), filepath.Join(root, "downloads", "z2.mkv")}
			}}
			if lost {
				opts.failBelow = base
			}
			f := newLinkFixture(t, opts, func(f *linkFixture) {
				target := filepath.Join(f.root, tc.target)
				for _, path := range []string{filepath.Join(target, "base", tc.file), filepath.Join(f.downloads, "z1.mkv"), filepath.Join(f.downloads, "z2.mkv")} {
					writeFile(t, path)
				}
				if tc.target == "elsewhere" {
					writeFile(t, filepath.Join(f.downloads, "Movie", "BDMV", "index.bdmv"))
					f.extra = []qbt.Torrent{{Hash: hPlain, SavePath: filepath.Join(target, "base"), State: qbt.TorrentStatePausedUp}}
				}
				require.NoError(t, os.Symlink(target, filepath.Join(f.downloads, "Movie", "BDMV", "in")))
				if !lost {
					private := filepath.Join(target, "base", "private")
					require.NoError(t, os.Mkdir(private, 0o750))
					deny(t, private)
				}
			})
			require.Equal(t, []linkRow{
				{path: "downloads/Movie", status: models.OrphanScanFileStatusPending},
				{path: "downloads/z1.mkv", status: models.OrphanScanFileStatusPending},
			}, f.rows(t), "%s, lost %v", tc.target, lost)
		}
	}
}

type failingStat struct {
	fsops.Backend
	paths []string
	err   error
	lstat bool
}

func (b failingStat) Lstat(ctx context.Context, path string) (*fsops.LstatInfo, error) {
	if b.lstat && slices.Contains(b.paths, path) {
		return nil, b.err
	}
	return b.Backend.Lstat(ctx, path)
}

func (b failingStat) Stat(ctx context.Context, path string) (*fsops.LstatInfo, error) {
	if slices.Contains(b.paths, path) {
		return nil, b.err
	}
	return b.Backend.Stat(ctx, path)
}

func TestLinkBaseDirs_AFailedLookupOfALinkBaseDirectoryBehindALinkKeepsTheFolders(t *testing.T) {
	for _, tc := range []struct {
		err                 error
		linked, lstat, kept bool
	}{
		{errLstat, true, false, true},
		{errLstat, false, false, false},
		{fsops.ErrConnectionLost, true, true, true},
		{os.ErrPermission, true, true, false},
		{os.ErrNotExist, true, true, false},
	} {
		a := newAliasFixture(t, linkOptions{abandonedDirs: true}, func(a *aliasFixture) {
			writeFile(t, filepath.Join(a.downloads, "Movie", "BDMV", "index.bdmv"))
			require.NoError(t, os.Mkdir(filepath.Join(a.downloads, "Gone"), 0o750))
			if tc.linked {
				require.NoError(t, os.Symlink(a.links, filepath.Join(a.root, "into")))
			}
		})
		base := filepath.Join(a.root, "into", "base")
		a.instance.HardlinkBaseDir = base
		a.svc.backendPool = fsops.NewPool(linkInstanceGetter{a.instance}, failingStat{local.NewBackend(), []string{base, filepath.Dir(base)}, tc.err, tc.lstat})

		reasons := a.confirm(t)
		require.Equal(t, "deleted: ", reasons["downloads/old.mkv"])
		for _, folder := range []string{"downloads/Movie", "downloads/Gone"} {
			if tc.kept {
				require.Contains(t, reasons[folder], tc.err.Error())
				continue
			}
			require.Equal(t, "deleted: ", reasons[folder])
		}
	}
}

func TestLinkBaseDirs_AnEmptyLinkBaseDirectoryLeavesAPartialScanPartial(t *testing.T) {
	opts := linkOptions{
		scheduled: true, autoCleanupMaxFiles: 100, abandonedDirs: true,
		baseDirs: func(root string) string { return filepath.Join(root, "downloads", "outer", "base") },
	}
	a := newAliasFixture(t, opts, func(a *aliasFixture) {
		require.NoError(t, os.MkdirAll(filepath.Join(a.downloads, "outer", "base"), 0o750))
		deny(t, ownTorrentThroughAPrivateFolder(t, a))
	})

	require.True(t, a.run(t).Partial)
	require.FileExists(t, filepath.Join(a.downloads, "old.mkv"))
}

func TestLinkBaseDirs_TheScanSaysThatATransferHoldsALinkBaseDirectory(t *testing.T) {
	for _, id := range []int{1, 2} {
		opts := linkOptions{beforeScan: func(f *linkFixture) { f.svc.SetTransfers(runningTransfer{id, f.links}) }}
		a := newAliasFixture(t, opts, func(a *aliasFixture) {
			writeFile(t, a.link("Peer", "peer.mkv"))
			writeFile(t, a.link("x.mkv"))
			a.add(2, hPeer, a.link("Peer"), qbt.TorrentStatePausedUp, "peer.mkv")
		})

		require.Equal(t, []linkRow{{path: "downloads/old.mkv", status: models.OrphanScanFileStatusPending}}, a.rows(t))
		require.Contains(t, a.run(t).ErrorMessage, "The folder of a running Transfer holds link base directory "+a.links)
		require.False(t, a.run(t).Partial)
	}
}

func TestLinkBaseDirs_AnInstanceThatSharesAScanPathStillProtectsItsOtherPaths(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
		writeFile(t, filepath.Join(a.downloads, "store", "x.mkv"))
		require.NoError(t, os.Symlink(filepath.Join(a.downloads, "store"), filepath.Join(a.root, "alt")))
		a.add(2, hPeer, filepath.Join(a.root, "alt"), qbt.TorrentStatePausedUp, "x.mkv")
		a.add(2, hPeerOwned, filepath.Join(a.downloads, "Movie"), qbt.TorrentStateMetaDl)
	})

	a.requireKept(t, "downloads/store/x.mkv", "through another path")
}

func TestLinkBaseDirs_AnInstanceThatStartsToUseAScanPathDuringTheReadProtectsIt(t *testing.T) {
	for _, state := range []qbt.TorrentState{qbt.TorrentStatePausedUp, qbt.TorrentStateCheckingUp} {
		opts := linkOptions{beforeScan: func(f *linkFixture) {
			list, reads := stubSync(f.svc).getAllTorrents, 0
			stubSync(f.svc).getAllTorrents = func(ctx context.Context, id int) ([]qbt.Torrent, error) {
				torrents, err := list(ctx, id)
				if id != 2 {
					return torrents, err
				}
				if reads++; reads == 1 {
					return torrents[:1], err
				}
				return torrents, err
			}
		}}
		a := newAliasFixture(t, opts, func(a *aliasFixture) {
			writeFile(t, a.link("Peer", "peer.mkv"))
			writeFile(t, filepath.Join(a.downloads, "late", "x.mkv"))
			a.add(2, hPeer, a.link("Peer"), qbt.TorrentStatePausedUp, "peer.mkv")
			if state == qbt.TorrentStateCheckingUp {
				a.add(2, hPeerOwned, filepath.Join(a.downloads, "late"), state)
				return
			}
			a.add(2, hPeerOwned, filepath.Join(a.downloads, "late"), state, "x.mkv")
		})

		require.Equal(t, []linkRow{{path: "downloads/old.mkv", status: models.OrphanScanFileStatusPending}}, a.rows(t))
		require.Equal(t, state == qbt.TorrentStateCheckingUp, a.run(t).Partial)
	}
}

type noIdentity struct {
	fsops.Backend
	path string
}

func (b noIdentity) Stat(ctx context.Context, path string) (*fsops.LstatInfo, error) {
	info, err := b.Backend.Stat(ctx, path)
	return b.without(info, path), err
}

func (b noIdentity) Lstat(ctx context.Context, path string) (*fsops.LstatInfo, error) {
	info, err := b.Backend.Lstat(ctx, path)
	return b.without(info, path), err
}

func (b noIdentity) without(info *fsops.LstatInfo, path string) *fsops.LstatInfo {
	if info == nil || path != b.path {
		return info
	}
	unknown := *info
	unknown.FileIDErr = errLstat
	return &unknown
}

func TestLinkBaseDirs_AFolderWhoseIdentityCannotBeReadKeepsTheDiscFolder(t *testing.T) {
	for name, path := range map[string]func(a *aliasFixture) string{
		"the link base directory":      func(a *aliasFixture) string { return filepath.Join(a.root, "into", "base") },
		"a folder in the disc folder":  func(a *aliasFixture) string { return filepath.Join(a.downloads, "Movie", "BDMV", "other") },
		"the folder of that directory": func(a *aliasFixture) string { return filepath.Join(a.root, "into") },
	} {
		t.Run(name, func(t *testing.T) {
			a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
				writeFile(t, filepath.Join(a.downloads, "Movie", "BDMV", "index.bdmv"))
				require.NoError(t, os.Mkdir(filepath.Join(a.downloads, "Movie", "BDMV", "other"), 0o750))
				require.NoError(t, os.MkdirAll(a.link("store", "base"), 0o750))
				require.NoError(t, os.Symlink(a.link("store"), filepath.Join(a.root, "into")))
			})
			a.instance.HardlinkBaseDir = filepath.Join(a.root, "into", "base")
			a.svc.backendPool = fsops.NewPool(linkInstanceGetter{a.instance}, noIdentity{local.NewBackend(), path(a)})

			reasons := a.confirm(t)
			require.Contains(t, reasons["downloads/Movie"], errLstat.Error())
			require.Equal(t, "deleted: ", reasons["downloads/old.mkv"])
			require.DirExists(t, filepath.Join(a.downloads, "Movie"))
		})
	}
}

func TestLinkBaseDirs_AScheduledRunWithOnlyLinkRowsEndsAfterAFailedWrite(t *testing.T) {
	for name, tc := range map[string]struct {
		sql    string
		status models.OrphanScanRunStatus
	}{
		"the first counts": {`CREATE TRIGGER reject BEFORE UPDATE OF files_found ON orphan_scan_runs WHEN NEW.files_kept = 0
			BEGIN SELECT RAISE(ABORT, 'write failed'); END`, models.OrphanScanRunStatusCompleted},
		"every count": {`CREATE TRIGGER reject BEFORE UPDATE OF files_found ON orphan_scan_runs
			BEGIN SELECT RAISE(ABORT, 'write failed'); END`, models.OrphanScanRunStatusFailed},
		"the kept rows": {`CREATE TRIGGER reject BEFORE UPDATE OF status ON orphan_scan_files
			BEGIN SELECT RAISE(ABORT, 'write failed'); END`, models.OrphanScanRunStatusFailed},
		"the preview": {`CREATE TRIGGER reject BEFORE UPDATE OF status ON orphan_scan_runs WHEN NEW.status IN ('preview_ready', 'deleting')
			BEGIN SELECT RAISE(ABORT, 'write failed'); END`, models.OrphanScanRunStatusCompleted},
	} {
		for _, partial := range []bool{true, false} {
			f := newLinkFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 100, missingSavePath: partial, failSQL: tc.sql}, func(f *linkFixture) {
				writeFile(t, filepath.Join(f.links, "x.mkv"))
			})

			run := f.run(t)
			require.Equal(t, tc.status, run.Status, "%s, partial %v: %s", name, partial, run.ErrorMessage)
			require.FileExists(t, filepath.Join(f.links, "x.mkv"))
			if tc.status == models.OrphanScanRunStatusCompleted {
				require.Equal(t, partial, run.Partial)
				require.Equal(t, []int{1, 1}, []int{run.FilesFound, run.FilesKept})
				require.Equal(t, []linkRow{{path: "links/x.mkv", only: true, status: models.OrphanScanFileStatusKept}}, f.rows(t))
			}
		}
	}
}

func TestLinkBaseDirs_ALinkedDirectoryWithAPrivateFolderIsReportedAsALink(t *testing.T) {
	opts := linkOptions{scheduled: true, autoCleanupMaxFiles: 100, baseDirs: func(root string) string { return filepath.Join(root, "alias") }}
	a := newAliasFixture(t, opts, func(a *aliasFixture) {
		require.NoError(t, os.Mkdir(a.link("private"), 0o750))
		deny(t, a.link("private"))
	})

	run := a.run(t)
	require.Contains(t, run.ErrorMessage, "Link base directory "+a.alias()+" is a symbolic link")
	require.NotContains(t, run.ErrorMessage, "Could not read")
	require.True(t, run.IdentityComplete)
	require.NoFileExists(t, filepath.Join(a.downloads, "old.mkv"))
}
