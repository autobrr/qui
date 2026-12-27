// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

//go:build !windows

package orphanscan

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/notifications"
)

func TestLinkRowGuard_AnSSHChangeSkipsADeletionOfOneKindOfRow(t *testing.T) {
	for _, folder := range []bool{true, false} {
		f := newModeFixture(t, "orphanscan-z17-ssh", models.FilesystemModeRemote, nil)
		f.setTier(models.SSHTierExec)
		if folder {
			require.NoError(t, os.Mkdir(filepath.Join(filepath.Dir(f.orphan), "Gone"), 0o750))
			require.NoError(t, os.Remove(f.orphan))
			settings, err := f.store.GetSettings(t.Context(), 1)
			require.NoError(t, err)
			settings.DeleteAbandonedDirs = true
			_, err = f.store.UpsertSettings(t.Context(), settings)
			require.NoError(t, err)
		}
		run := f.scan(t, "manual")
		replacePinOnFileMap(t, f)
		f.svc.executeDeletion(t.Context(), 1, run.ID, deleteEveryRow)
		rows, err := f.store.ListFiles(t.Context(), run.ID, 100, 0, "")
		require.NoError(t, err)
		require.Len(t, rows, 1)
		require.Equal(t, folder, rows[0].IsAbandonedDir)
		require.Equal(t, models.OrphanScanFileStatusSkipped, rows[0].Status)
	}
}

func TestBuildFileMap_EachInstanceHasItsReadDeadline(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
		writeFile(t, a.link("T", "x.mkv"))
		a.add(2, hPeer, filepath.Join(a.downloads, "Peer"), qbt.TorrentStatePausedUp, "p.mkv")
	})
	rows, err := a.store.GetFilesForDeletion(t.Context(), a.runID)
	require.NoError(t, err)
	left := map[int]time.Duration{}
	files := stubSync(a.svc).getTorrentFilesBatch
	stubSync(a.svc).getTorrentFilesBatch = func(ctx context.Context, id int, hashes []string) (map[string]qbt.TorrentFiles, error) {
		if deadline, ok := ctx.Deadline(); ok {
			left[id] = time.Until(deadline).Round(time.Minute)
		}
		return files(ctx, id, hashes)
	}
	want := map[int]time.Duration{1: 5 * time.Minute, 2: 2 * time.Minute, 3: 2 * time.Minute}
	require.Empty(t, a.svc.newLinkRowGuard(t.Context(), a.instance, local.NewBackend(), &buildFileMapResult{}, rows).held)
	require.Equal(t, want, left)

	clear(left)
	delete(want, 3)
	_, err = a.svc.buildFileMap(t.Context(), a.instance, local.NewBackend(), scanScope{PersistedRoots: []string{a.downloads}})
	require.NoError(t, err)
	require.Equal(t, want, left)
}

func TestLinkRowGuard_ChecksTheRoutedTorrents(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) { writeFile(t, a.link("T", "x.mkv")) })
	rows, err := a.store.GetFilesForDeletion(t.Context(), a.runID)
	require.NoError(t, err)
	guard := func(own *buildFileMapResult) *linkRowGuard {
		return a.svc.newLinkRowGuard(t.Context(), a.instance, local.NewBackend(), own, rows)
	}
	require.Contains(t, guard(&buildFileMapResult{metadataRoots: []string{"/routed"}}).held, "this instance has a torrent in /routed")
	routed := guard(&buildFileMapResult{torrentPaths: []string{a.alias("T", "x.mkv")}})
	for _, row := range rows {
		if row.LinkBaseDirOnly {
			require.Equal(t, linkRowInUse, routed.keeps(t.Context(), local.NewBackend(), row))
		}
	}
}

func TestLinkBaseDirs_NameRulesOfHeldDirectoriesAndTheirFolders(t *testing.T) {
	d := local.NewBackend().Paths()
	walk, warnings := withoutHeldLinkBaseDirs(d, []string{"/a", "/b", "/c"}, []string{"/a", "/b"}, "X")
	require.Equal(t, []string{"/c"}, walk)
	require.Len(t, warnings, 2)

	folders := []OrphanFile{{Path: "/x/base"}, {Path: "/x"}, {Path: "/x/base/in"}, {Path: "/y"}}
	require.Equal(t, []OrphanFile{{Path: "/x/base/in"}, {Path: "/y"}}, dropRowsHolding(d, folders, []string{"/x/base"}))
}

func TestLinkBaseDirs_AFolderThatHoldsADirectoryItCannotLookUpIsNotAnAbandonedFolder(t *testing.T) {
	outer := func(root string) string { return filepath.Join(root, "downloads", "outer") }
	opts := linkOptions{abandonedDirs: true, baseDirs: func(root string) string { return filepath.Join(outer(root), "base") }}
	opts.beforeScan = func(f *linkFixture) {
		f.svc.backendPool = fsops.NewPool(linkInstanceGetter{f.instance}, failingStat{local.NewBackend(), []string{outer(f.root), filepath.Join(outer(f.root), "base")}, os.ErrPermission, false})
	}
	a := newAliasFixture(t, opts, func(a *aliasFixture) {
		require.NoError(t, os.MkdirAll(filepath.Join(outer(a.root), "base"), 0o750))
	})
	require.Equal(t, []linkRow{oldRow}, a.rows(t))
}

func TestLinkBaseDirs_LookupErrorsThatDoNotKeepFolders(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(*aliasFixture) {})
	_, err := linkBaseDirAncestorKeys(t.Context(), failingStat{local.NewBackend(), []string{a.alias()}, os.ErrPermission, false}, a.instance, []string{a.alias()})
	require.NoError(t, err)
	_, err = linkBaseDirAncestorKeys(t.Context(), failingStat{local.NewBackend(), []string{a.links}, errLstat, false}, a.instance, []string{a.links, a.alias()})
	require.NoError(t, err)
}

func TestLinkBaseDirs_AHeldDirectoryWinsOverAFolderWhoseIdentityCannotBeRead(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
		disc := filepath.Join(a.downloads, "Movie", "BDMV")
		writeFile(t, filepath.Join(disc, "index.bdmv"))
		require.NoError(t, os.Mkdir(filepath.Join(disc, "a"), 0o750))
		require.NoError(t, os.Mkdir(filepath.Join(disc, "base"), 0o750))
		require.NoError(t, os.Symlink(filepath.Join(disc, "base"), filepath.Join(a.root, "into")))
	})
	disc := filepath.Join(a.downloads, "Movie", "BDMV")
	info, err := local.NewBackend().Stat(t.Context(), filepath.Join(disc, "base"))
	require.NoError(t, err)
	base, err := fileKey(info, a.instance)
	require.NoError(t, err)
	p := &protectedPaths{d: local.NewBackend().Paths(), linkBaseDirs: []string{filepath.Join(a.root, "into")}, linkBaseDirIDs: func(info *fsops.LstatInfo) bool {
		key, ok := fsops.FileKeyOf(info.FileID, a.instance)
		return ok && key == base
	}}
	held, err := p.linkBaseDirIn(t.Context(), disc, noIdentity{local.NewBackend(), filepath.Join(disc, "a")})
	require.NoError(t, err)
	require.True(t, held)
}

func TestLinkRowGuard_AHelperTorrentDoesNotProtectAScanPath(t *testing.T) {
	for _, id := range []int{1, 2} {
		a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
			a.add(2, hPeerOwned, filepath.Join(a.downloads, "Peer"), qbt.TorrentStatePausedUp, "p.mkv")
		})
		stubSync(a.svc).helpers = map[string]bool{hHelper: true}
		a.add(id, hHelper, a.downloads, qbt.TorrentStatePausedUp, "old.mkv")
		require.Equal(t, "deleted: ", a.confirm(t)["downloads/old.mkv"])
	}
}

func TestLinkBaseDirs_AScheduledRunThatIsCanceledKeepsNothing(t *testing.T) {
	f := newLinkFixture(t, linkOptions{autoCleanupMaxFiles: 100}, func(*linkFixture) {})
	writeFile(t, filepath.Join(f.links, "x.mkv"))
	f.svc.beforePreviewReady = func() {
		run, err := f.store.GetMostRecentActiveRun(t.Context(), 1)
		if assert.NoError(t, err) {
			assert.NoError(t, f.svc.CancelRun(t.Context(), run.ID))
		}
	}
	var err error
	f.runID, err = f.svc.TriggerScan(t.Context(), 1, "scheduled")
	require.NoError(t, err)
	f.svc.WaitForRuns()
	require.Equal(t, models.OrphanScanRunStatusCanceled, f.run(t).Status)
	require.Equal(t, []linkRow{{path: "links/x.mkv", only: true, status: models.OrphanScanFileStatusPending}}, f.rows(t))
}

func TestLinkBaseDirs_AnUnreadableFolderElsewhereDoesNotHoldADirectory(t *testing.T) {
	opts := linkOptions{baseDirs: func(root string) string { return filepath.Join(root, "first") + "," + filepath.Join(root, "links") }}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.links, "x.mkv"))
		for _, dir := range []string{filepath.Join(f.downloads, "private"), filepath.Join(f.root, "first", "private")} {
			require.NoError(t, os.MkdirAll(dir, 0o750))
			deny(t, dir)
		}
	})
	require.Contains(t, f.rows(t), linkRow{path: "links/x.mkv", only: true, status: models.OrphanScanFileStatusPending})
	require.Contains(t, f.run(t).ErrorMessage, "The first path is "+filepath.Join(f.root, "first", "private"))
	require.NotContains(t, f.run(t).ErrorMessage, "every file in link base directory "+f.links)
}

func TestFileKeys_AddGapKeepsTheFirstPath(t *testing.T) {
	keys := newFileKeys()
	keys.addGap("/a")
	keys.addGap("/b")
	require.Equal(t, 2, keys.gaps)
	require.Equal(t, "/a", keys.firstGap)
}

func TestLinkBaseDirs_TheScanNamesAFileWithoutAnIdentity(t *testing.T) {
	f := newLinkFixture(t, linkOptions{noIdentityBelow: func(root string) string { return filepath.Join(root, "links") }}, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.links, "x.mkv"))
	})
	require.Contains(t, f.run(t).ErrorMessage, "The first path is "+filepath.Join(f.links, "x.mkv"))
}

func TestLinkBaseDirs_AFailedRemovalOfOldKeptRowsDoesNotFailTheRun(t *testing.T) {
	f := newLinkFixture(t, linkOptions{scheduled: true, autoCleanupMaxFiles: 100, failSQL: `CREATE TRIGGER reject BEFORE DELETE ON orphan_scan_files
		BEGIN SELECT RAISE(ABORT, 'delete failed'); END`}, func(f *linkFixture) { writeFile(t, filepath.Join(f.links, "x.mkv")) })
	f.runID = f.scan(t, true)
	require.Equal(t, models.OrphanScanRunStatusCompleted, f.run(t).Status, f.run(t).ErrorMessage)
	require.Equal(t, 1, f.run(t).FilesKept)
}

func TestLinkBaseDirs_TheReasonOfADeletionComesAfterTheScanWarning(t *testing.T) {
	opts := linkOptions{
		peerSavePath: func(root string) string { return filepath.Join(root, "elsewhere") }, peerMagnet: true,
		baseDirs: func(root string) string { return filepath.Join(root, "links") + "," + filepath.Join(root, "linked") },
	}
	f := newLinkFixture(t, opts, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.links, "x.mkv"))
		require.NoError(t, os.Symlink(f.links, filepath.Join(f.root, "linked")))
	})
	require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, f.runID))
	f.svc.WaitForRuns()
	require.Contains(t, f.run(t).ErrorMessage, "is a symbolic link")
	require.Contains(t, f.run(t).ErrorMessage, "so rows from link base directories are kept")
}

func TestLinkBaseDirs_AFolderAfterTheOneWhoseIdentityCannotBeReadChangesNothing(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
		disc := filepath.Join(a.downloads, "Movie", "BDMV")
		writeFile(t, filepath.Join(disc, "index.bdmv"))
		require.NoError(t, os.Mkdir(filepath.Join(disc, "a"), 0o750))
		require.NoError(t, os.Mkdir(filepath.Join(disc, "z"), 0o750))
	})
	a.svc.backendPool = fsops.NewPool(linkInstanceGetter{a.instance}, noIdentity{local.NewBackend(), filepath.Join(a.downloads, "Movie", "BDMV", "a")})
	require.Contains(t, a.confirm(t)["downloads/Movie"], errLstat.Error())
	require.DirExists(t, filepath.Join(a.downloads, "Movie"))
}

func TestLinkBaseDirs_APartialManualRunWithOnlyLinkRowsNotifies(t *testing.T) {
	events := make(chan notifications.Event, 10)
	f := newLinkFixture(t, linkOptions{autoCleanupMaxFiles: 100, events: events, missingSavePath: true}, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.links, "x.mkv"))
	})
	require.True(t, f.run(t).Partial)
	require.Len(t, events, 1)
	require.True(t, (<-events).OrphanScanPartial)
}

func TestLinkBaseDirs_TheScanReportsADirectoryThatIsALoopOrBelowAFile(t *testing.T) {
	baseDirs := func(root string) string {
		return filepath.Join(root, "loop") + "," + filepath.Join(root, "file", "links") + "," + filepath.Join(root, "missing")
	}
	f := newLinkFixture(t, linkOptions{baseDirs: baseDirs}, func(f *linkFixture) {
		writeFile(t, filepath.Join(f.downloads, "old.mkv"))
		writeFile(t, filepath.Join(f.root, "file"))
		require.NoError(t, os.Symlink("loop", filepath.Join(f.root, "loop")))
	})
	run := f.run(t)
	require.Equal(t, models.OrphanScanRunStatusPreviewReady, run.Status)
	require.Contains(t, run.ErrorMessage, "Link base directory "+filepath.Join(f.root, "loop")+" is a symbolic link")
	require.Contains(t, run.ErrorMessage, "Could not read link base directory "+filepath.Join(f.root, "file", "links"))
	require.NotContains(t, run.ErrorMessage, "missing")
	require.Equal(t, []linkRow{{path: "downloads/old.mkv", status: models.OrphanScanFileStatusPending}}, f.rows(t))
}
