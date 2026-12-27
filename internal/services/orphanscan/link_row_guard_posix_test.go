// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

//go:build !windows

package orphanscan

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"
)

func TestLinkRowGuard_KeepsEveryLinkRowWhileATorrentHasNoFileList(t *testing.T) {
	for _, state := range []qbt.TorrentState{qbt.TorrentStateCheckingUp, qbt.TorrentStateMetaDl} {
		for _, tc := range []struct {
			name, reason string
			id           int
			scanned      func(a *aliasFixture) string
		}{
			{"another instance", `instance "peer" has a torrent`, 2, nil},
			{"another instance the scan read for a link base directory", `instance "peer" has a torrent`, 2, func(a *aliasFixture) string { return a.link("Peer") }},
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

func TestLinkRowGuard_KeepsAFileThatAHelperTorrentUses(t *testing.T) {
	for _, id := range []int{1, 2} {
		for _, below := range []func(a *aliasFixture) string{
			func(a *aliasFixture) string { return a.link("T") },
			func(a *aliasFixture) string { return a.alias("T") },
		} {
			a := newAliasFixture(t, linkOptions{}, func(a *aliasFixture) {
				writeFile(t, a.link("T", "x.mkv"))
				writeFile(t, a.link("T", "stray.mkv"))
			})
			stubSync(a.svc).helpers = map[string]bool{hHelper: true}
			a.add(id, hHelper, below(a), qbt.TorrentStatePausedUp, "x.mkv")

			a.requireKept(t, "links/T/x.mkv", "")
			require.FileExists(t, a.link("T", "x.mkv"))
			require.NoFileExists(t, a.link("T", "stray.mkv"))
		}
	}
}
