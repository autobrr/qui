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

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
)

var oldRow = linkRow{path: "downloads/old.mkv", status: models.OrphanScanFileStatusPending}

func TestLinkPeers_AScanSkipsThePendingFoldersOfAll(t *testing.T) {
	for _, first := range []int{2, 3} {
		second := 5 - first
		a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
			writeFile(t, a.link("A", "a.mkv"))
			writeFile(t, a.link("B", "b.mkv"))
			writeFile(t, a.link("stray.mkv"))
			a.add(first, hPeer, a.link("A"), qbt.TorrentStateCheckingUp)
			a.add(second, hOther, a.link("B"), qbt.TorrentStatePausedUp, "b.mkv")
		})
		require.Equal(t, []linkRow{oldRow, {path: "links/stray.mkv", only: true, status: models.OrphanScanFileStatusPending}}, a.rows(t))
		require.Contains(t, a.run(t).ErrorMessage, "has a torrent in "+a.link("A"))
	}
}

func TestLinkPeers_AScanProtectsTheFilesOfAll(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
		writeFile(t, a.link("A", "a.mkv"))
		writeFile(t, a.link("B", "b.mkv"))
		a.add(2, hPeer, a.link("A"), qbt.TorrentStatePausedUp, "a.mkv")
		a.add(3, hOther, a.link("B"), qbt.TorrentStatePausedUp, "b.mkv")
	})
	require.Equal(t, []linkRow{oldRow}, a.rows(t))
}

type runningTransfers map[int]string

func (r runningTransfers) RunningFolders(_ context.Context, id int) ([]string, error) {
	if r[id] == "" {
		return nil, nil
	}
	return []string{r[id]}, nil
}

func TestLinkPeers_AScanSkipsTheTransferFoldersOfAll(t *testing.T) {
	opts := linkOptions{beforeScan: func(f *linkFixture) {
		f.svc.SetTransfers(runningTransfers{2: filepath.Join(f.links, "TA"), 3: filepath.Join(f.links, "TB")})
	}}
	a := newAliasFixture(t, opts, func(a *aliasFixture) {
		writeFile(t, a.link("TA", "a.mkv"))
		writeFile(t, a.link("TB", "b.mkv"))
		writeFile(t, a.link("stray.mkv"))
		a.add(2, hPeer, a.link("P"), qbt.TorrentStatePausedUp, "p.mkv")
		a.add(3, hOther, a.link("Q"), qbt.TorrentStatePausedUp, "q.mkv")
	})
	require.Equal(t, []linkRow{oldRow, {path: "links/stray.mkv", only: true, status: models.OrphanScanFileStatusPending}}, a.rows(t))
	require.Contains(t, a.run(t).ErrorMessage, "has a running Transfer")
}

func TestLinkPeers_AScanSaysThatAPendingTorrentHoldsALinkBaseDirectory(t *testing.T) {
	base := func(root string) string { return filepath.Join(root, "x", "links") }
	a := newAliasFixture(t, linkOptions{baseDirs: base}, func(a *aliasFixture) {
		writeFile(t, filepath.Join(base(a.root), "s.mkv"))
		a.add(2, hPeer, filepath.Join(a.root, "x"), qbt.TorrentStateMetaDl)
	})
	require.Equal(t, []linkRow{oldRow}, a.rows(t))
	require.False(t, a.run(t).Partial)
	require.Contains(t, a.run(t).ErrorMessage, "holds link base directory "+base(a.root))
}

func TestLinkBaseDirs_AFailedWriteOfTheDirectoriesFailsARunWithLinkFolders(t *testing.T) {
	for _, files := range []bool{false, true} {
		f := newLinkFixture(t, linkOptions{abandonedDirs: true, failSQL: `CREATE TRIGGER reject BEFORE UPDATE OF link_base_dirs ON orphan_scan_runs
			BEGIN SELECT RAISE(ABORT, 'write failed'); END`}, func(f *linkFixture) {
			require.NoError(t, os.MkdirAll(filepath.Join(f.links, "Gone"), 0o750))
			if files {
				writeFile(t, filepath.Join(f.links, "x.mkv"))
			}
		})
		require.Equal(t, models.OrphanScanRunStatusFailed, f.run(t).Status)
	}
}

func TestLinkBaseDirs_AFailedFolderCheckIsPartialOnlyWithAScanPathFolder(t *testing.T) {
	for _, parent := range []string{"downloads", "links"} {
		a := newAliasFixture(t, linkOptions{abandonedDirs: true}, func(a *aliasFixture) {
			require.NoError(t, os.MkdirAll(filepath.Join(a.root, parent, "Gone"), 0o750))
			deny(t, ownTorrentThroughAPrivateFolder(t, a))
		})
		run := a.run(t)
		require.Contains(t, run.ErrorMessage, "No abandoned directories are listed")
		require.Equal(t, parent == "downloads", run.Partial)
	}
}

func TestLinkBaseDirs_AFailedLookupKeepsTheOtherLinkBaseDirectories(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
		require.NoError(t, os.MkdirAll(filepath.Join(a.downloads, "base"), 0o750))
	})
	base := filepath.Join(a.downloads, "base")
	backend := failingStat{local.NewBackend(), []string{a.alias()}, errLstat, false}
	keys, err := linkBaseDirAncestorKeys(t.Context(), backend, a.instance, []string{a.alias(), base})
	require.ErrorIs(t, err, errLstat)
	info, err := backend.Stat(t.Context(), base)
	require.NoError(t, err)
	key, err := fileKey(info, a.instance)
	require.NoError(t, err)
	require.Contains(t, keys, key)
}

func TestLinkRowGuard_ADeletionWhoseRowsAllStayReadsNoIdentity(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
		writeFile(t, a.link("x.mkv"))
		require.NoError(t, os.Remove(filepath.Join(a.downloads, "old.mkv")))
	})
	owned := filepath.Join(a.downloads, "mydata", "owned.mkv")
	a.svc.backendPool = fsops.NewPool(linkInstanceGetter{a.instance}, failingStat{local.NewBackend(), []string{owned}, errLstat, false})
	require.Contains(t, a.confirm(t)["links/x.mkv"], "skipped: could not check which files torrents use")
	require.Equal(t, models.OrphanScanRunStatusCompleted, a.run(t).Status, a.run(t).ErrorMessage)
}

func TestLinkBaseDirs_ALostConnectionDuringTheLookupIsReported(t *testing.T) {
	for _, file := range []string{"Movie/BDMV/index.bdmv", ""} {
		a := newAliasFixture(t, linkOptions{abandonedDirs: true}, func(a *aliasFixture) {
			if file != "" {
				writeFile(t, filepath.Join(a.downloads, file))
				return
			}
			require.NoError(t, os.Mkdir(filepath.Join(a.downloads, "Gone"), 0o750))
		})
		a.svc.backendPool = fsops.NewPool(linkInstanceGetter{a.instance}, failingStat{local.NewBackend(), []string{a.links}, fsops.ErrConnectionLost, true})
		a.confirm(t)
		require.Contains(t, a.run(t).ErrorMessage, "the connection to the remote instance was lost")
	}
}

func TestLinkRowGuard_ARowThatIsGoneIsNotUnchecked(t *testing.T) {
	a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) { writeFile(t, a.link("x.mkv")) })
	require.NoError(t, os.Remove(a.link("x.mkv")))
	require.Equal(t, "skipped: file no longer exists", a.confirm(t)["links/x.mkv"])
}

func TestLinkPeers_AnInstanceThatSharesAScanPathInOneReadIsNotALinkPeer(t *testing.T) {
	for _, read := range []int{1, 2} {
		a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
			writeFile(t, filepath.Join(a.downloads, "store", "x.mkv"))
			require.NoError(t, os.Symlink(filepath.Join(a.downloads, "store"), a.link("alt")))
		})
		a.add(2, hPeer, a.link("alt"), qbt.TorrentStatePausedUp, "x.mkv")
		a.add(2, hPeerOwned, filepath.Join(a.downloads, "Movie"), qbt.TorrentStateMetaDl)
		list, reads := stubSync(a.svc).getAllTorrents, 0
		stubSync(a.svc).getAllTorrents = func(ctx context.Context, id int) ([]qbt.Torrent, error) {
			torrents, err := list(ctx, id)
			if id != 2 {
				return torrents, err
			}
			if reads++; reads != read {
				return torrents[:1], err
			}
			return torrents, err
		}
		result, err := a.svc.buildFileMap(t.Context(), a.instance, local.NewBackend(), scanScope{TorrentPaths: true, LinkBaseDirs: []string{a.links}, PersistedRoots: []string{a.downloads}})
		require.NoError(t, err)
		require.Contains(t, result.torrentPaths, a.link("alt", "x.mkv"), "read %d", read)
	}
}

func TestLinkPeers_OnlyTheLinkWalkSeesTheirFiles(t *testing.T) {
	d := local.NewBackend().Paths()
	own, peer := NewTorrentFileMap(d), NewTorrentFileMap(d)
	own.Add("/links/own.mkv")
	peer.Add("/links/peer.mkv")
	protected := &protectedPaths{d: d, files: own}

	linked := protected.withLinkPeers(&buildFileMapResult{linkPeers: linkPeerProtection{files: peer}})
	require.True(t, linked.torrentFile("/links/own.mkv"))
	require.True(t, linked.torrentFile("/links/peer.mkv"))
	require.False(t, protected.torrentFile("/links/peer.mkv"))
}
