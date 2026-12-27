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

func TestLinkBaseDirs_AnEmptyLinkBaseDirectoryReachedThroughALinkIsNotAnAbandonedFolder(t *testing.T) {
	aliased := filepath.Join("dl", "base")
	for _, atTheScan := range []bool{true, false} {
		base := ""
		opts := linkOptions{abandonedDirs: true}
		if atTheScan {
			opts.baseDirs = func(root string) string { return filepath.Join(root, aliased) }
		}
		a := newAliasFixture(t, opts, func(a *aliasFixture) {
			base = filepath.Join(a.downloads, "base")
			require.NoError(t, os.MkdirAll(base, 0o750))
			require.NoError(t, os.Symlink(a.downloads, filepath.Join(a.root, "dl")))
		})
		if atTheScan {
			require.Equal(t, []linkRow{{path: "downloads/old.mkv", status: models.OrphanScanFileStatusPending}}, a.rows(t))
			continue
		}
		a.instance.HardlinkBaseDir = filepath.Join(a.root, aliased)
		a.requireKept(t, "downloads/base", "link base directory")
		require.DirExists(t, base)
	}
}

func TestLinkBaseDirs_DeletionKeepsADiscFolderThatHoldsALinkBaseDirectoryBehindALinkIntoIt(t *testing.T) {
	for _, parent := range []string{"downloads", "links"} {
		for _, exists := range []bool{true, false} {
			movie := ""
			a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
				movie = filepath.Join(a.root, parent, "Movie")
				writeFile(t, filepath.Join(movie, "BDMV", "index.bdmv"))
				require.NoError(t, os.Symlink(filepath.Join(movie, "BDMV"), filepath.Join(a.root, "into")))
				if exists {
					writeFile(t, filepath.Join(movie, "BDMV", "base", "x.mkv"))
				}
			})
			a.instance.HardlinkBaseDir = a.links + "," + filepath.Join(a.root, "into", "base")

			a.requireKept(t, parent+"/Movie", "link base directory")
			require.FileExists(t, filepath.Join(movie, "BDMV", "index.bdmv"))
		}
	}
}

func TestLinkBaseDirs_DeletionKeepsADiscFolderItCannotCheckForALinkBaseDirectory(t *testing.T) {
	movie := ""
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
		movie = filepath.Join(a.downloads, "Movie")
		writeFile(t, filepath.Join(movie, "BDMV", "index.bdmv"))
	})
	a.svc.backendPool = fsops.NewPool(linkInstanceGetter{a.instance}, &faultyFolderWalk{Backend: local.NewBackend(), dir: movie, startErr: fsops.ErrConnectionLost})

	reasons := a.confirm(t)
	require.Contains(t, reasons["downloads/Movie"], "failed: ")
	require.Contains(t, reasons["downloads/Movie"], fsops.ErrConnectionLost.Error())
	require.Contains(t, a.run(t).ErrorMessage, "the connection to the remote instance was lost")
	require.DirExists(t, movie)
}

func TestLinkBaseDirs_DeletionDeletesADiscFolderBesideALinkBaseDirectory(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
		writeFile(t, filepath.Join(a.downloads, "Movie", "BDMV", "index.bdmv"))
		require.NoError(t, os.Symlink(a.root, filepath.Join(a.downloads, "Movie", "BDMV", "up")))
	})

	require.Equal(t, "deleted: ", a.confirm(t)["downloads/Movie"])
	require.DirExists(t, a.links)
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
		"a torrent without a file list in a folder qui may not look up": func(t *testing.T, a *aliasFixture) {
			a.add(2, hPeer, lock(t, a), qbt.TorrentStateCheckingUp)
		},
		"a magnet in a folder qui may not look up": func(t *testing.T, a *aliasFixture) {
			a.add(2, hPeer, lock(t, a), qbt.TorrentStateMetaDl)
		},
		"a folder behind a link": func(t *testing.T, a *aliasFixture) {
			store := filepath.Join(a.root, "store")
			writeFile(t, filepath.Join(store, "locked", "peer.mkv"))
			require.NoError(t, os.Symlink(store, a.link("store")))
			deny(t, filepath.Join(store, "locked"))
			a.add(2, hPeer, a.link("store"), qbt.TorrentStatePausedUp, "locked/peer.mkv")
		},
	} {
		t.Run("at the scan, "+name, func(t *testing.T) {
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

		t.Run("at the deletion, "+name, func(t *testing.T) {
			a := newAliasFixture(t, linkOptions{abandonedDirs: true}, func(a *aliasFixture) {
				require.NoError(t, os.MkdirAll(filepath.Join(a.downloads, "Gone"), 0o750))
				writeFile(t, a.link("x.mkv"))
			})
			add(t, a)

			a.requireKept(t, "links/x.mkv", "")
			require.NoDirExists(t, filepath.Join(a.downloads, "Gone"))
			require.FileExists(t, a.link("x.mkv"))
		})
	}
}

func TestLinkBaseDirs_AScanDoesNotListTheFilesBelowATorrentWithoutAFileListOfAnotherInstance(t *testing.T) {
	for _, state := range []qbt.TorrentState{qbt.TorrentStateCheckingUp, qbt.TorrentStateMetaDl} {
		a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
			writeFile(t, a.link("TrackerB", "checked.mkv"))
			writeFile(t, a.link("stray.mkv"))
			a.add(2, hPeer, a.link("TrackerB"), state)
		})

		require.Equal(t, []linkRow{
			{path: "downloads/old.mkv", status: models.OrphanScanFileStatusPending},
			{path: "links/stray.mkv", only: true, status: models.OrphanScanFileStatusPending},
		}, a.rows(t))
	}
}

func TestLinkBaseDirs_DeletionKeepsADiscFolderThatHoldsALinkBaseDirectoryOfTheScan(t *testing.T) {
	for _, base := range []string{"into/base", "downloads/Movie/BDMV/linked", "downloads/Movie/BDMV/base", "downloads/Movie"} {
		a := newAliasFixture(t, linkOptions{baseDirs: func(root string) string { return filepath.Join(root, base) }}, func(a *aliasFixture) {
			disc := filepath.Join(a.downloads, "Movie", "BDMV")
			writeFile(t, filepath.Join(disc, "index.bdmv"))
			require.NoError(t, os.Mkdir(filepath.Join(disc, "base"), 0o750))
			require.NoError(t, os.Symlink(disc, filepath.Join(a.root, "into")))
			require.NoError(t, os.Symlink(a.links, filepath.Join(disc, "linked")))
		})
		a.instance.HardlinkBaseDir = a.links

		a.requireKept(t, "downloads/Movie", "link base directory")
	}
}

func TestLinkRowGuard_KeepsAFileThatAnotherInstanceNamesInAnotherUnicodeForm(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) { writeFile(t, a.link("T", "Cafe\u0301.mkv")) })
	a.add(2, hPeer, a.link("T"), qbt.TorrentStatePausedUp, "Caf\u00e9.mkv")

	a.requireKept(t, "links/T/Cafe\u0301.mkv", linkRowInUse)
}

func TestLinkRowGuard_KeepsAFolderThatAnotherInstanceNamesInAnotherUnicodeForm(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) { writeFile(t, a.link("Cafe\u0301", "BDMV", "index.bdmv")) })
	a.add(2, hPeer, a.links, qbt.TorrentStatePausedUp, "Caf\u00e9/BDMV/00001.m2ts")

	a.requireKept(t, "links/Cafe\u0301", linkRowInUse)
}

func TestLinkBaseDirs_AScheduledRunCleansUpWhenItCannotSaveItsCounts(t *testing.T) {
	f := newLinkFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 100, failSQL: `
		CREATE TRIGGER reject_counts BEFORE UPDATE OF files_found ON orphan_scan_runs
		BEGIN SELECT RAISE(ABORT, 'count write failed'); END`}, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.downloads, "old.mkv"))
	})

	require.Equal(t, models.OrphanScanRunStatusCompleted, f.run(t).Status)
	require.NoFileExists(t, filepath.Join(f.downloads, "old.mkv"))
}

func TestLinkBaseDirs_ALinkBaseDirectoryItCannotLookUpIsNotMissing(t *testing.T) {
	base := func(root string) string { return filepath.Join(root, "locked", "links") }
	f := newLinkFixture(t, linkOptions{noTorrents: true, noDefaultSavePath: true, baseDirs: base}, func(f *linkFixture) {
		writeFile(t, filepath.Join(base(f.root), "x.mkv"))
		locked := filepath.Join(f.root, "locked")
		deny(t, locked)
	})

	run := f.run(t)
	require.Equal(t, models.OrphanScanRunStatusCompleted, run.Status)
	require.Contains(t, run.ErrorMessage, "Could not read link base directory "+base(f.root))
}

func TestLinkBaseDirs_AFailedWriteOfTheDirectoriesStillCountsTheDiscFolders(t *testing.T) {
	f := newLinkFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 1, failSQL: `CREATE TRIGGER reject BEFORE UPDATE OF link_base_dirs ON orphan_scan_runs
		BEGIN SELECT RAISE(ABORT, 'write failed'); END`}, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.downloads, "old.mkv"))
		writeFile(t, filepath.Join(f.downloads, "Movie", "BDMV", "index.bdmv"))
		writeFile(t, filepath.Join(f.downloads, "Show", "BDMV", "index.bdmv"))
		require.NoError(t, os.Mkdir(f.links, 0o750))
	})
	require.Equal(t, models.OrphanScanRunStatusPreviewReady, f.run(t).Status)
	require.Equal(t, []linkRow{{path: "downloads/old.mkv", status: models.OrphanScanFileStatusPending}}, f.rows(t))
}

func TestLinkBaseDirs_AFailedWriteOfTheDirectoriesLeavesTheRestOfTheListUnchanged(t *testing.T) {
	pending := func(path string) linkRow {
		return linkRow{path: "downloads/" + path, status: models.OrphanScanFileStatusPending}
	}
	for _, tc := range []struct {
		maxFiles           int
		listed, afterError []linkRow
	}{
		{maxFiles: 2, listed: []linkRow{pending("Set/Movie"), pending("big.mkv")}, afterError: []linkRow{pending("big.mkv")}},
		{
			maxFiles:   10,
			listed:     []linkRow{pending("Gone"), pending("Set"), pending("Set/Movie"), pending("big.mkv"), pending("small.mkv")},
			afterError: []linkRow{pending("Gone"), pending("big.mkv"), pending("small.mkv")},
		},
	} {
		for _, failSQL := range []string{"", `CREATE TRIGGER reject BEFORE UPDATE OF link_base_dirs ON orphan_scan_runs
			BEGIN SELECT RAISE(ABORT, 'write failed'); END`} {
			f := newLinkFixture(t, linkOptions{maxFilesPerRun: tc.maxFiles, abandonedDirs: true, failSQL: failSQL}, func(f *linkFixture) {
				writeSized(t, filepath.Join(f.downloads, "Set", "Movie", "BDMV", "index.bdmv"), 3)
				writeSized(t, filepath.Join(f.downloads, "big.mkv"), 2)
				writeSized(t, filepath.Join(f.downloads, "small.mkv"), 1)
				for _, dir := range []string{filepath.Join(f.downloads, "Set", "Movie", "Empty"), filepath.Join(f.downloads, "Gone"), f.links} {
					require.NoError(t, os.Mkdir(dir, 0o750))
				}
			})
			want := tc.listed
			if failSQL != "" {
				want = tc.afterError
			}
			require.Equal(t, want, f.rows(t), "max files %d, failed write %v", tc.maxFiles, failSQL != "")
		}
	}
}

type changeAtWalk struct {
	fsops.Backend
	root   string
	change func()
}

func (b changeAtWalk) WalkDir(ctx context.Context, root string, opts fsops.WalkOptions) (<-chan fsops.WalkEntry, error) {
	if root == b.root {
		b.change()
	}
	return b.Backend.WalkDir(ctx, root, opts)
}

func TestLinkBaseDirs_ADirectoryThatAppearsDuringTheScanIsNotWalked(t *testing.T) {
	f := newLinkFixture(t, linkOptions{postBuild: func(f *linkFixture) {
		f.svc.backendPool = fsops.NewPool(linkInstanceGetter{f.instance}, changeAtWalk{local.NewBackend(), f.downloads, func() {
			writeFile(t, filepath.Join(f.links, "x.mkv"))
		}})
	}}, func(f *linkFixture) { writeFile(t, filepath.Join(f.downloads, "old.mkv")) })
	require.FileExists(t, filepath.Join(f.links, "x.mkv"))
	require.Empty(t, f.run(t).LinkBaseDirs)
	require.Equal(t, 1, f.progress.RootsTotal)
	require.Equal(t, []linkRow{{path: "downloads/old.mkv", status: models.OrphanScanFileStatusPending}}, f.rows(t))
}

func TestLinkBaseDirs_DeletionKeepsADiscFolderThatIsALinkBaseDirectoryInAnotherOne(t *testing.T) {
	baseDirs := func(root string) string {
		return filepath.Join(root, "links") + "," + filepath.Join(root, "links", "T", "Movie")
	}
	a := newAliasFixture(t, linkOptions{baseDirs: baseDirs}, func(a *aliasFixture) { writeFile(t, a.link("T", "Movie", "BDMV", "index.bdmv")) })
	a.requireKept(t, "links/T/Movie", "link base directory")
}

func TestLinkBaseDirs_DeletionKeepsWhatReplacesALinkBaseDirectoryOnTheList(t *testing.T) {
	for _, linked := range []bool{true, false} {
		movie := ""
		a := newAliasFixture(t, linkOptions{baseDirs: func(root string) string { return filepath.Join(root, "downloads", "Movie") }}, func(a *aliasFixture) {
			movie = filepath.Join(a.downloads, "Movie")
			writeFile(t, filepath.Join(movie, "BDMV", "index.bdmv"))
		})
		moved := filepath.Join(a.root, "moved")
		require.NoError(t, os.Rename(movie, moved))
		if linked {
			require.NoError(t, os.Symlink(moved, movie))
		} else {
			writeFile(t, movie)
		}

		a.requireKept(t, "downloads/Movie", "link base directory")
	}
}

func TestLinkBaseDirs_AWalkWithoutAResultForgetsEveryNameOfAFileThatATorrentUses(t *testing.T) {
	base := func(root string) string { return filepath.Join(root, "downloads", "Movie", "BDMV", "in", "base") }
	for _, hardlinked := range []bool{false, true} {
		opts := linkOptions{baseDirs: base, failBelow: base}
		if !hardlinked {
			opts.aliases = func(root string) []string {
				return []string{
					filepath.Join(root, "downloads", "A.mkv"), filepath.Join(root, "elsewhere", "base", "kept.mkv"),
					filepath.Join(base(root), "kept.mkv"), filepath.Join(base(root), "more", "kept.mkv"),
				}
			}
		}
		f := newLinkFixture(t, opts, func(f *linkFixture) {
			elsewhere := filepath.Join(f.root, "elsewhere")
			kept := filepath.Join(elsewhere, "base", "kept.mkv")
			for _, path := range []string{kept, filepath.Join(f.downloads, "A.mkv"), filepath.Join(f.downloads, "Movie", "BDMV", "index.bdmv")} {
				writeFile(t, path)
			}
			more := filepath.Join(elsewhere, "base", "more", "kept.mkv")
			require.NoError(t, os.Mkdir(filepath.Dir(more), 0o750))
			require.NoError(t, os.Link(kept, more))
			require.NoError(t, os.Symlink(elsewhere, filepath.Join(f.downloads, "Movie", "BDMV", "in")))
			f.extra = []qbt.Torrent{{Hash: hPlain, SavePath: filepath.Join(elsewhere, "base"), State: qbt.TorrentStatePausedUp}}
		})
		want := []linkRow{
			{path: "downloads/Movie", status: models.OrphanScanFileStatusPending},
			{path: "elsewhere/base/more/kept.mkv", status: models.OrphanScanFileStatusPending},
		}
		if hardlinked {
			want = slices.Insert(want, 0, linkRow{path: "downloads/A.mkv", status: models.OrphanScanFileStatusPending})
		}
		require.Equal(t, want, f.rows(t), "hardlinked %v", hardlinked)
	}
}

func TestLinkBaseDirs_TheRunStoresTheLinkBaseDirectoriesThatItDoesNotWalk(t *testing.T) {
	inside := func(folders ...string) func(root string) []string {
		return func(root string) []string {
			dirs := make([]string, len(folders))
			for i, folder := range folders {
				dirs[i] = filepath.Join(root, folder, "links")
			}
			return dirs
		}
	}
	all := inside("ignored", "ignored/links", "magnet", "peer")
	f := newLinkFixture(t, linkOptions{
		baseDirs:     func(root string) string { return strings.Join(all(root), ",") },
		ignorePaths:  inside("ignored"),
		magnetIn:     func(root string) string { return filepath.Join(root, "magnet") },
		peerSavePath: func(root string) string { return filepath.Join(root, "peer") },
		peerFails:    true,
	}, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.downloads, "old.mkv"))
		for _, dir := range all(f.root) {
			writeFile(t, filepath.Join(dir, "x.mkv"))
		}
	})
	require.Equal(t, all(f.root), f.run(t).LinkBaseDirs)
	require.Equal(t, []linkRow{{path: "downloads/old.mkv", status: models.OrphanScanFileStatusPending}}, f.rows(t))
}

func TestLinkBaseDirs_AWalkWithoutAResultKeepsTheFirstFileOfTheScanKnown(t *testing.T) {
	opts := linkOptions{
		aliases: func(root string) []string {
			return []string{filepath.Join(root, "downloads", "0.mkv"), filepath.Join(root, "downloads", "mydata", "owned.mkv")}
		},
		failBelow: func(root string) string { return filepath.Join(root, "links") },
	}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.downloads, "0.mkv"))
		writeFile(t, filepath.Join(f.links, "x.mkv"))
	})
	require.Empty(t, f.rows(t))
}

func TestLinkBaseDirs_AWalkWithoutAResultLeavesTheOtherLinkBaseDirectoriesAlone(t *testing.T) {
	opts := linkOptions{
		baseDirs: func(root string) string { return filepath.Join(root, "links") + "," + filepath.Join(root, "other") },
		aliases: func(root string) []string {
			return []string{filepath.Join(root, "links", "a.mkv"), filepath.Join(root, "links", "b.mkv")}
		},
		failBelow: func(root string) string { return filepath.Join(root, "other") },
	}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		for _, path := range opts.aliases(f.root) {
			writeFile(t, path)
		}
		writeFile(t, filepath.Join(f.root, "other", "x.mkv"))
	})
	require.Equal(t, []linkRow{{path: "links/a.mkv", only: true, status: models.OrphanScanFileStatusPending}}, f.rows(t))
}

func TestLinkBaseDirs_AMissingOneBesideAnExistingOneKeepsItsParentFolder(t *testing.T) {
	opts := linkOptions{abandonedDirs: true, baseDirs: func(root string) string {
		return filepath.Join(root, "links") + "," + filepath.Join(root, "downloads", "Later", "links")
	}}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		for _, dir := range []string{f.links, filepath.Join(f.downloads, "Later"), filepath.Join(f.downloads, "Gone")} {
			require.NoError(t, os.MkdirAll(dir, 0o750))
		}
	})
	require.Equal(t, []linkRow{{path: "downloads/Gone", status: models.OrphanScanFileStatusPending}}, f.rows(t))
}
