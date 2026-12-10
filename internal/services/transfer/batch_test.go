// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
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

func (r *rig) stopRunning() error {
	for _, b := range r.svc.Batches() {
		if b.Running {
			return r.svc.StopBatch(b.ID)
		}
	}
	return errors.New("no batch runs")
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
	return transfer.BatchRequest{SourceInstanceID: r.source.ID, TargetInstanceID: r.target.ID, Hashes: hashes}
}

func (r *rig) runBatch(req transfer.BatchRequest) transfer.Batch {
	r.t.Helper()
	started, err := r.svc.StartBatch(r.t.Context(), req)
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
	first, err := r.svc.StartBatch(t.Context(), r.batch(items...))
	require.NoError(t, err)
	<-planning

	_, err = r.svc.StartBatch(t.Context(), r.batch(items...))
	require.ErrorIs(t, err, transfer.ErrBatchRunning)
	other := transfer.BatchRequest{SourceInstanceID: r.target.ID, TargetInstanceID: r.source.ID}
	_, err = r.svc.StartBatch(t.Context(), other)
	require.NoError(t, err, "a batch of another source starts")
	require.ErrorIs(t, r.svc.DismissBatch(first.ID), transfer.ErrBatchPlanning)

	close(release)
	r.svc.Wait()
	second, err := r.svc.StartBatch(t.Context(), r.batch(items...))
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
	require.ElementsMatch(t, []int64{first.ID, second.ID}, ids(), "the report of the first batch stays until the user closes it")
	require.NoError(t, r.svc.DismissBatch(first.ID))
	require.Equal(t, []int64{second.ID}, ids())
}

func TestTheSummaryOfABatchPlansNoTorrent(t *testing.T) {
	r := newRigOn(t, onDisk, onDisk)
	items := r.seedItems(3)
	r.sync.SetCopyGroups(qbittorrent.NewCopyGroups(map[int]map[string]uint64{}, nil, []int{r.source.ID}))
	_, err := r.svc.BatchSummary(t.Context(), r.batch(items...))
	require.NoError(t, err)
	before := r.requests()

	summary, err := r.svc.BatchSummary(t.Context(), r.batch(items...))

	require.NoError(t, err)
	require.Equal(t, 3, summary.Torrents)
	require.True(t, summary.BytesKnown)
	require.Equal(t, int64(20+21+22), summary.Bytes)
	require.Equal(t, transfer.WayLocal, summary.Way)
	require.False(t, summary.NoFileAccess)
	require.True(t, summary.FreeKnown)
	require.Positive(t, summary.Free)
	require.Zero(t, r.src.Calls("torrents/files")+r.src.Calls("torrents/export"), "the summary reads no torrent of the selection")
	require.LessOrEqual(t, r.requests()-before, 1, "at most the preferences of the target")
}

func TestTheSummaryOfABatchReadsTheFreeSpaceOfTheGivenOrTheDefaultSavePath(t *testing.T) {
	r := newRigOn(t, onDisk, onDisk)
	items := r.seedItems(2)
	r.src.Edit(items[0], func(t *qbtstub.Torrent) { t.Category = "tv" })
	given := filepath.Join(r.dstDir, "given")
	for _, tc := range []struct {
		name     string
		save     transfer.Part
		category transfer.Part
		at       string
		others   bool
	}{
		{"a given save path", transfer.Given(given), transfer.Given(""), given, false},
		{"the save path of the source", transfer.FromSource(), transfer.Given(""), r.dstDir, true},
		{"the category of the source", transfer.Given(""), transfer.FromSource(), r.dstDir, true},
		{"no category", transfer.Given(""), transfer.Given(""), r.dstDir, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := r.batch(items...)
			req.Placement.SavePath, req.Placement.Category = tc.save, tc.category
			r.disk.mu.Lock()
			r.disk.statfsAt = nil
			r.disk.mu.Unlock()

			summary, err := r.svc.BatchSummary(t.Context(), req)

			require.NoError(t, err)
			require.True(t, summary.FreeKnown)
			require.Equal(t, filepath.Clean(tc.at), summary.FreeAt)
			require.Equal(t, tc.others, summary.OtherFolders, "the torrents can land in other folders")
			r.disk.mu.Lock()
			defer r.disk.mu.Unlock()
			require.Equal(t, filepath.Clean(tc.at), r.disk.statfsAt[0])
		})
	}
}

func TestTheSummaryOfABatchGivesNoSizeBeforeTheUniqueSize(t *testing.T) {
	r := newRigOn(t, onDisk, onDisk)
	items := r.seedItems(2)
	r.sync.SetCopyGroups(nil)

	summary, err := r.svc.BatchSummary(t.Context(), r.batch(items...))
	require.NoError(t, err)
	require.False(t, summary.BytesKnown)
	require.Zero(t, summary.Bytes, "no sum that counts shared files twice")

	r.sync.SetCopyGroups(qbittorrent.NewCopyGroups(map[int]map[string]uint64{}, nil, []int{r.source.ID}))
	summary, err = r.svc.BatchSummary(t.Context(), r.batch(items...))
	require.NoError(t, err)
	require.True(t, summary.BytesKnown)
	require.Equal(t, int64(20+21), summary.Bytes)
}

func TestStopEndsTheBatchAndCountsTheTickedCrossSeedsThatAStartedTransferMoves(t *testing.T) {
	r := newRigOn(t, onDisk, onDisk)
	pack := newPack(t)
	r.seed(pack)
	episode := r.seedEpisodeOf(pack, episode1)
	items := r.seedItems(20)
	stopped := make(chan error, 1)
	groups := r.deps.Groups.(*crossseed.Service)
	r.deps.Groups = &planWatch{SharerFinder: groups, order: groups, hash: items[0], reached: func() { stopped <- r.stopRunning() }}
	r.restart()

	unknown := strings.Repeat("e", 40)

	b := r.runBatch(r.batch(append(append([]string{unknown, pack.hash}, items...), episode)...))

	require.NoError(t, <-stopped)
	require.True(t, b.Stopped)
	require.Equal(t, b.Transfers+1, b.Started, "the episode moved with the pack")
	require.Equal(t, b.Started+1, b.Planned, "and the unknown torrent was skipped")
	require.Equal(t, []transfer.Skip{{Kind: transfer.SkipRefused, Reason: "seedbox has no torrent " + unknown + ".", Torrents: 1}}, b.Skipped)
	require.False(t, b.Running)
	require.Less(t, b.Planned, b.Total)
	rows := r.transfers()
	require.Len(t, rows, b.Transfers)
	for _, row := range rows {
		require.Equal(t, transfer.StateDone, row.State, row.FailureReason, "the started Transfers continue")
	}
}

type planWatch struct {
	transfer.SharerFinder
	order interface {
		SeasonPacksFirst(ctx context.Context, instanceID int, hashes []string) []string
	}
	hash    string
	once    sync.Once
	reached func()
}

func (w *planWatch) SeasonPacksFirst(ctx context.Context, instanceID int, hashes []string) []string {
	return w.order.SeasonPacksFirst(ctx, instanceID, hashes)
}

func (w *planWatch) FindSourceMatches(ctx context.Context, instanceID int, hashes []string) (*crossseed.DeleteMatchesResponse, error) {
	if slices.Contains(hashes, w.hash) {
		w.once.Do(w.reached)
	}
	return w.SharerFinder.FindSourceMatches(ctx, instanceID, hashes)
}

type groupsFailOnce struct {
	transfer.SharerFinder
	failed atomic.Bool
}

func (g *groupsFailOnce) FindSourceMatches(ctx context.Context, instanceID int, hashes []string) (*crossseed.DeleteMatchesResponse, error) {
	if g.failed.CompareAndSwap(false, true) {
		return nil, errors.New("the index is busy")
	}
	return g.SharerFinder.FindSourceMatches(ctx, instanceID, hashes)
}

func TestABatchTriesATorrentOnceMoreAfterAFailure(t *testing.T) {
	r := newRigOn(t, onDisk, onDisk)
	items := r.seedItems(1)
	r.deps.Groups = &groupsFailOnce{SharerFinder: r.deps.Groups}
	r.restart()

	b := r.runBatch(r.batch(items...))

	require.Empty(t, b.Skipped)
	require.Equal(t, 1, b.Transfers)
}

func TestABatchOfAnotherRunOfQuiHasAnotherID(t *testing.T) {
	r := newRigOn(t, onDisk, onDisk)
	items := r.seedItems(1)
	first := r.runBatch(r.batch(items...))
	r.restart()

	second, err := r.svc.StartBatch(t.Context(), r.batch(items...))
	require.NoError(t, err)
	r.svc.Wait()

	require.NotEqual(t, first.ID, second.ID)
	require.ErrorIs(t, r.svc.StopBatch(first.ID), transfer.ErrBatchNotFound, "a Stop of the old run ends no batch of the new run")
}
