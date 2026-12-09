// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/transfer"
)

func TestATransferThatStartsDuringAMoveReadsTheNewFolder(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	var move sync.Once
	r.dst.OnSync = func() {
		if r.src.Calls("torrents/export") == 0 {
			return
		}
		move.Do(func() {
			require.NoError(t, r.sync.SetLocation(t.Context(), r.source.ID, []string{s.hash}, r.srcPath("moved"),
				qbittorrent.Actor{Kind: qbittorrent.ActorUser}))
		})
	}

	record := r.run(r.request(s))

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, r.srcPath("moved"), record.Members[0].SourceSavePath)
}

func TestATransferThatStartsDuringAWriteToAnotherTorrentPlansOnce(t *testing.T) {
	r := newRig(t)
	first, second, third := newShow(t, showName), newShow(t, "Other.Show.S02.720p-GRP"), newShow(t, "Third.Show.S03.720p-GRP")
	r.seed(first)
	for name, s := range map[string]show{"Other.Show.S02.720p-GRP": second, "Third.Show.S03.720p-GRP": third} {
		write(t, filepath.Join(r.srcDir, name), s.files)
		r.src.Seed(s.data, r.srcPath())
	}
	copying, held := make(chan struct{}), make(chan struct{})
	release := sync.OnceFunc(func() { close(held) })
	t.Cleanup(release)
	var copyOnce sync.Once
	r.disk.onWrite = func(string) {
		copyOnce.Do(func() {
			close(copying)
			<-held
		})
	}
	var armed atomic.Int64
	armed.Store(-1)
	var move sync.Once
	r.dst.OnSync = func() {
		if since := armed.Load(); since < 0 || int64(r.src.Calls("torrents/export")) <= since {
			return
		}
		move.Do(func() {
			require.NoError(t, r.sync.SetLocation(t.Context(), r.source.ID, []string{third.hash}, r.srcPath("elsewhere"),
				qbittorrent.Actor{Kind: qbittorrent.ActorUser}))
		})
	}

	firstID, err := r.svc.Start(t.Context(), r.request(first))
	require.NoError(t, err)
	<-copying
	exports := r.src.Calls("torrents/export")
	armed.Store(int64(exports))
	secondID, err := r.svc.Start(t.Context(), r.request(second))
	require.NoError(t, err)

	require.Equal(t, 1, r.src.Writes("torrents/setLocation"), "a write finished while the Transfer started")
	require.Equal(t, exports+1, r.src.Calls("torrents/export"), "the torrent of the Transfer did not change, so the Transfer plans once")
	release()
	r.svc.Wait()
	for _, id := range []int64{firstID, secondID} {
		record, err := r.store.Get(t.Context(), id)
		require.NoError(t, err)
		require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	}
}

func TestAStartDuringAWriteOfQuiSendsTheRequestsOfItsPlanOnly(t *testing.T) {
	started := func(written bool) requests {
		r := newOccupiedRig(t)
		s := newShow(t, showName)
		r.seed(s)
		r.readBoth()
		var once sync.Once
		r.dst.OnSync = func() {
			if !written {
				return
			}
			once.Do(func() {
				release, err := r.sync.Admit(t.Context(), r.source.ID,
					qbittorrent.Change{Kind: qbittorrent.ChangeSetLocation}.On([]string{s.hash}), qbittorrent.Actor{Kind: qbittorrent.ActorUser})
				require.NoError(t, err)
				release()
			})
		}
		before := r.readsOfQBittorrent()
		id, err := r.svc.Start(t.Context(), r.request(s))
		require.NoError(t, err)
		require.Equal(t, transfer.StateWaiting, r.get(id).State)
		return r.since(before)
	}

	require.Equal(t, started(false), started(true))
}
