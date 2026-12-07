// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/transfer"
)

func (r *rig) seedItems(n int) []string {
	r.t.Helper()
	hashes := make([]string, n)
	for i := range n {
		name := fmt.Sprintf("%s.%d.mkv", title(i), 1950+i%70)
		data := numbered(fmt.Sprintf("I%03d", i), 20+i)
		require.NoError(r.t, os.WriteFile(filepath.Join(r.srcDir, name), data, 0o600))
		file, hash := singleFileTorrent(r.t, name, data)
		r.src.Seed(file, r.srcPath())
		hashes[i] = hash
	}
	return hashes
}

func title(i int) string {
	word := []byte{'A' + byte(i/676%26), 'a' + byte(i/26%26), 'a' + byte(i%26)}
	return fmt.Sprintf("%sbor.%sdel", word, word[1:])
}

func (r *rig) seedIncomplete() string {
	r.t.Helper()
	file, hash := singleFileTorrent(r.t, "Missing.Item.mkv", numbered("M", 20))
	r.src.Seed(file, r.srcPath())
	return hash
}

func (r *rig) hold(hash string) {
	r.t.Helper()
	require.NoError(r.t, r.store.Create(r.t.Context(), &transfer.Record{
		Kind: transfer.KindTransfer, State: transfer.StateFailed, StartedBy: transfer.StartedByUser, RetryAt: time.Now().Add(365 * 24 * time.Hour),
		SourceInstanceID: r.source.ID, TargetInstanceID: r.target.ID,
		Members: []transfer.Member{{Hash: mustParse(r.t, hash), Name: "held", SourceSavePath: r.srcPath(), TargetInstanceID: r.target.ID}},
	}))
}

func (r *rig) batch(hashes ...string) transfer.BatchRequest {
	return transfer.BatchRequest{Request: transfer.Request{SourceInstanceID: r.source.ID, TargetInstanceID: r.target.ID}, Hashes: hashes}
}

func (r *rig) runBatch(req transfer.BatchRequest) transfer.Batch {
	r.t.Helper()
	started, err := r.svc.StartBatch(req)
	require.NoError(r.t, err)
	r.svc.Wait()
	for _, b := range r.svc.Batches() {
		if b.ID == started.ID {
			return b
		}
	}
	r.t.Fatalf("batch %d is gone", started.ID)
	return transfer.Batch{}
}

func (r *rig) transfers() []transfer.Row {
	r.t.Helper()
	list, err := r.store.List(r.t.Context(), transfer.Filters[""], 1000, 0)
	require.NoError(r.t, err)
	return list.Rows
}

func TestATransferBatchStartsATransferForEachTorrentOrGroup(t *testing.T) {
	for _, leave := range []bool{false, true} {
		t.Run(fmt.Sprintf("leave cross-seeds %t", leave), func(t *testing.T) {
			r := newRigOn(t, onDisk, onDisk, func(c *transfer.Config) { c.PerSource = 8 })
			items := r.seedItems(300)
			pack := newPack(t)
			r.seed(pack)
			episode := r.seedEpisodeOf(pack, episode1)
			incomplete := r.seedIncomplete()
			r.hold(items[7])
			req := r.batch(append(append([]string{}, items...), pack.hash, incomplete, episode)...)
			req.LeaveCrossSeeds = leave

			b := r.runBatch(req)

			require.False(t, b.Running)
			require.Equal(t, 303, b.Total)
			require.Equal(t, 303, b.Planned)
			require.Equal(t, 301, b.Started, "299 items, the pack, and its cross-seed")
			require.Equal(t, 300, b.Transfers, "the pack and its cross-seed move in one Transfer")
			require.ElementsMatch(t, []transfer.Skip{
				{Kind: transfer.SkipHeld, Reason: "Another Transfer holds the torrent.", Torrents: 1},
				{Kind: transfer.SkipIncomplete, Reason: "The torrent is not complete.", Torrents: 1},
			}, b.Skipped)
			done := 0
			for _, row := range r.transfers() {
				if row.State == transfer.StateDone {
					done++
				}
			}
			require.Equal(t, 300, done)
			require.True(t, r.dst.Has(pack.hash))
			require.True(t, r.dst.Has(episode))
			require.False(t, r.dst.Has(items[7]))
			require.True(t, r.src.Has(incomplete))
		})
	}
}

func TestATransferBatchSendsNoMoreRequestsThanSingleStarts(t *testing.T) {
	setup := func(t *testing.T) (*rig, []string) {
		r := newRigOn(t, onDisk, onDisk)
		items := r.seedItems(3)
		pack := newPack(t)
		r.seed(pack)
		return r, append(items, pack.hash, r.seedEpisodeOf(pack, episode1))
	}

	single, hashes := setup(t)
	for _, hash := range hashes {
		req := single.batch().Request
		req.Hash = hash
		_, err := single.svc.Start(t.Context(), req)
		if hash == hashes[len(hashes)-1] {
			require.ErrorContains(t, err, "seedbox has no torrent", "the cross-seed moved with its pack")
		} else {
			require.NoError(t, err)
		}
		single.svc.Wait()
	}
	batched, hashes := setup(t)
	b := batched.runBatch(batched.batch(hashes...))

	require.Equal(t, 5, b.Started)
	require.Equal(t, 4, b.Transfers)
	require.Less(t, batched.requests(), single.requests())
}

func TestStopEndsTheBatchAndTheStartedTransfersContinue(t *testing.T) {
	r := newRigOn(t, onDisk, onDisk)
	items := r.seedItems(20)
	var once sync.Once
	stopped := make(chan error, 1)
	r.dst.SetOnAdd(func(string) {
		once.Do(func() { stopped <- r.svc.StopBatch(1) })
	})

	b := r.runBatch(r.batch(items...))

	require.NoError(t, <-stopped)
	require.True(t, b.Stopped)
	require.False(t, b.Running)
	require.Less(t, b.Planned, 20)
	require.Equal(t, b.Planned, b.Started)
	rows := r.transfers()
	require.Len(t, rows, b.Transfers)
	for _, row := range rows {
		require.Equal(t, transfer.StateDone, row.State, row.FailureReason)
	}
}

func TestOneTransferBatchPlansAtATimeForEachSource(t *testing.T) {
	r := newRigOn(t, onDisk, onDisk)
	items := r.seedItems(2)
	release := make(chan struct{})
	planning := make(chan struct{})
	var once sync.Once
	r.src.OnSync = func() {
		once.Do(func() {
			close(planning)
			<-release
		})
	}
	first, err := r.svc.StartBatch(r.batch(items...))
	require.NoError(t, err)
	<-planning

	_, err = r.svc.StartBatch(r.batch(items...))
	require.ErrorIs(t, err, transfer.ErrBatchRunning)
	other := transfer.BatchRequest{Request: transfer.Request{SourceInstanceID: r.target.ID, TargetInstanceID: r.source.ID}}
	_, err = r.svc.StartBatch(other)
	require.NoError(t, err, "a batch of another source starts")
	require.ErrorIs(t, r.svc.DismissBatch(first.ID), transfer.ErrBatchPlanning)

	close(release)
	r.svc.Wait()
	second, err := r.svc.StartBatch(r.batch(items...))
	require.NoError(t, err, "the source takes a new batch after the first ended")
	r.svc.Wait()
	ids := func() []int64 {
		var out []int64
		for _, b := range r.svc.Batches() {
			if b.SourceInstanceID == r.source.ID {
				out = append(out, b.ID)
			}
		}
		return out
	}
	require.Equal(t, []int64{first.ID, second.ID}, ids(), "the report of the first batch stays until the user closes it")
	require.NoError(t, r.svc.DismissBatch(first.ID))
	require.Equal(t, []int64{second.ID}, ids())
}

func TestTheSummaryOfABatchPlansNoTorrent(t *testing.T) {
	r := newRigOn(t, onDisk, onDisk)
	items := r.seedItems(3)
	_, err := r.svc.BatchSummary(t.Context(), r.batch(items...))
	require.NoError(t, err)
	before := r.requests()

	summary, err := r.svc.BatchSummary(t.Context(), r.batch(items...))

	require.NoError(t, err)
	require.Equal(t, 3, summary.Torrents)
	require.Equal(t, int64(20+21+22), summary.Bytes)
	require.Equal(t, transfer.WayLocal, summary.Way)
	require.True(t, summary.FreeKnown)
	require.Positive(t, summary.Free)
	require.Zero(t, r.src.Calls("torrents/files")+r.src.Calls("torrents/export"), "the summary reads no torrent of the selection")
	require.LessOrEqual(t, r.requests()-before, 1, "at most the preferences of the target")
}

func TestTheSummaryOfABatchReadsTheFreeSpaceWhereTheTorrentsLand(t *testing.T) {
	r := newRigOn(t, onDisk, onDisk)
	items := r.seedItems(2)
	given := filepath.Join(r.dstDir, "given")
	for _, tc := range []struct {
		name string
		save transfer.Part
		want string
	}{
		{"the save path of the source", transfer.FromSource(), filepath.Clean(r.srcPath())},
		{"a given save path", transfer.Given(given), given},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := r.batch(items...)
			req.Placement.SavePath = tc.save
			r.disk.mu.Lock()
			r.disk.statfsAt = nil
			r.disk.mu.Unlock()

			summary, err := r.svc.BatchSummary(t.Context(), req)

			require.NoError(t, err)
			require.True(t, summary.FreeKnown)
			r.disk.mu.Lock()
			defer r.disk.mu.Unlock()
			require.NotEmpty(t, r.disk.statfsAt)
			require.Equal(t, tc.want, r.disk.statfsAt[0])
		})
	}
}
