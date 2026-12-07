// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/pkg/infohash"
)

func (r *rig) seedEpisodeOf(pack show, name string) string {
	r.t.Helper()
	data, hash := singleFileTorrent(r.t, name, pack.files[name])
	r.src.Seed(data, r.srcPath(showName))
	return hash
}

func hashes(values ...string) []infohash.Hash {
	return infohash.ParseAll(values)
}

func memberHashes(record *transfer.Record) []string {
	out := make([]string, len(record.Members))
	for i, m := range record.Members {
		out[i] = m.Hash.String()
	}
	return out
}

func TestTransferLeavesTheCrossSeedsOnTheSource(t *testing.T) {
	r := newRig(t)
	pack := newPack(t)
	r.seed(pack)
	episodeHash := r.seedEpisodeOf(pack, episode2)
	req := r.request(pack)
	req.LeaveCrossSeeds = true

	preview, err := r.svc.Preview(t.Context(), req)
	require.NoError(t, err)
	require.Len(t, preview.Left, 1)
	require.Len(t, preview.Members, 1)

	record := r.run(req)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, []string{pack.hash}, memberHashes(record))
	require.Contains(t, logOf(record), `1 cross-seed stays on seedbox, because "Move its cross-seeds too" is off.`)
	require.Equal(t, contents(pack, showName), tree(t, r.dstDir))
	require.True(t, r.seeding(r.target.ID, pack.hash))
	require.False(t, r.dst.Has(episodeHash))
	require.False(t, r.src.Has(pack.hash))
	require.True(t, r.seeding(r.source.ID, episodeHash))
	require.Equal(t, string(pack.files[episode2]), tree(t, r.srcDir)[showName+"/"+episode2], "the cross-seed reads its file on the source")
}

func TestTransferHoldsEachCrossSeedThatItLeaves(t *testing.T) {
	r := newRig(t)
	pack := newPack(t)
	r.seed(pack)
	e1, e2 := r.seedEpisodeOf(pack, episode1), r.seedEpisodeOf(pack, episode2)
	var held []bool
	var once sync.Once
	r.disk.onWrite = func(string) {
		once.Do(func() {
			held = []bool{r.store.IsClaimed(r.source.ID, mustParse(t, e1)), r.store.IsClaimed(r.source.ID, mustParse(t, e2))}
		})
	}
	req := r.request(pack)
	req.LeaveCrossSeeds = true

	record := r.run(req)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Contains(t, logOf(record), "2 cross-seeds stay on seedbox")
	require.Equal(t, []bool{true, true}, held, "the Transfer moves 1 torrent and holds the 2 cross-seeds that it leaves")
}

func TestTransferWithoutCrossSeedsLogsNoCrossSeedThatStays(t *testing.T) {
	r := newRig(t)
	pack := newPack(t)
	r.seed(pack)
	req := r.request(pack)
	req.LeaveCrossSeeds = true

	record := r.run(req)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.NotContains(t, logOf(record), "cross-seed")
}

func TestTransferTakesTheSelectedCrossSeedsOnly(t *testing.T) {
	for _, tc := range []struct {
		name    string
		allowed func(pack show, e1, e2 string) []string
		moves   func(pack show, e1, e2 string) []string
		left    int
	}{
		{
			name:    "a selected cross-seed moves in the same Transfer",
			allowed: func(pack show, e1, e2 string) []string { return []string{pack.hash, e1, e2} },
			moves:   func(pack show, e1, e2 string) []string { return []string{e1, pack.hash, e2} },
		},
		{
			name:    "a torrent outside the selection does not join two selected torrents",
			allowed: func(_ show, e1, e2 string) []string { return []string{e1, e2} },
			moves:   func(_ show, e1, _ string) []string { return []string{e1} },
			left:    1,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			pack := newPack(t)
			r.seed(pack)
			e1, e2 := r.seedEpisodeOf(pack, episode1), r.seedEpisodeOf(pack, episode2)
			req := transfer.Request{SourceInstanceID: r.source.ID, Hash: e1, TargetInstanceID: r.target.ID, LeaveCrossSeeds: true,
				Allowed: transfer.Only(hashes(tc.allowed(pack, e1, e2)...)...)}

			preview, err := r.svc.Preview(t.Context(), req)
			require.NoError(t, err)
			require.Len(t, preview.Left, tc.left)
			record := r.run(req)

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.ElementsMatch(t, tc.moves(pack, e1, e2), memberHashes(record))
			for _, hash := range []string{pack.hash, e1, e2} {
				require.NotEqual(t, r.src.Has(hash), r.dst.Has(hash), "a torrent is on one side only")
			}
		})
	}
}

func TestTransferOfASelectedGroupTakesTheFilesFromTheSource(t *testing.T) {
	r := newRig(t)
	pack := newPack(t)
	r.seed(pack)
	episodeHash := r.seedEpisodeOf(pack, episode2)
	req := r.request(pack)
	req.LeaveCrossSeeds = true
	req.Allowed = transfer.Only(hashes(pack.hash, episodeHash)...)

	record := r.run(req)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.ElementsMatch(t, []string{pack.hash, episodeHash}, memberHashes(record))
	require.Equal(t, contents(pack, showName), tree(t, r.dstDir))
	require.Empty(t, tree(t, r.srcDir))
}

func TestTransferWithNoCopyLeavesTheTargetOnManualManagementWhileACrossSeedStays(t *testing.T) {
	for _, tc := range []struct {
		name      string
		crossSeed bool
		managed   bool
	}{
		{name: "a cross-seed stays on the source", crossSeed: true},
		{name: "no torrent stays on the source", managed: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRigOn(t, onDisk, onDisk)
			r.dst.AutoManagement = true
			r.dst.AddCategory("tv", r.srcDir)
			pack := newPack(t)
			r.seed(pack)
			var episodeHash string
			if tc.crossSeed {
				episodeHash = r.seedEpisodeOf(pack, episode2)
			}
			req := r.request(pack)
			req.Placement.Category = transfer.Given("tv")
			req.LeaveCrossSeeds = true

			record := r.run(req)

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Equal(t, transfer.WayNone, record.Way)
			var managed bool
			r.dst.Edit(pack.hash, func(landed *qbtstub.Torrent) { managed = landed.AutoTMM })
			require.Equal(t, tc.managed, managed)
			if tc.crossSeed {
				require.True(t, r.seeding(r.source.ID, episodeHash))
				_, err := os.Stat(filepath.Join(r.srcDir, showName, episode2))
				require.NoError(t, err)
			}
		})
	}
}

func TestRetryTakesTheTorrentsOfTheFirstStart(t *testing.T) {
	r := newRig(t)
	pack := newPack(t)
	r.seed(pack)
	e2, e3 := r.seedEpisodeOf(pack, episode2), r.seedEpisodeOf(pack, episode3)
	r.dst.Reject = http.StatusInternalServerError
	req := r.request(pack)
	req.LeaveCrossSeeds = true
	req.Allowed = transfer.Only(hashes(pack.hash, e2)...)
	failed := r.run(req)
	require.NoError(t, r.svc.Cancel(t.Context(), failed.ID))
	r.svc.Wait()
	r.dst.Reject = 0
	r.restart()
	require.Equal(t, &transfer.Choices{LeaveCrossSeeds: true, Allowed: transfer.Only(hashes(pack.hash, e2)...)}, r.get(failed.ID).Options.Choices,
		"the record keeps the torrents that the Transfer may take across a restart")

	id, err := r.svc.Retry(t.Context(), failed.ID)
	require.NoError(t, err)
	r.svc.Wait()

	record := r.get(id)
	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.ElementsMatch(t, []string{pack.hash, e2}, memberHashes(record))
	require.True(t, r.seeding(r.source.ID, e3))
	require.False(t, r.dst.Has(e3))
}

func TestTransferWaitsForATransferOfACrossSeedThatItLeaves(t *testing.T) {
	r := newRig(t)
	pack := newPack(t)
	r.seed(pack)
	episodeHash := r.seedEpisodeOf(pack, episode2)
	episode := transfer.Request{SourceInstanceID: r.source.ID, Hash: episodeHash, TargetInstanceID: r.target.ID, LeaveCrossSeeds: true}
	var whileHeld error
	var once sync.Once
	r.disk.onWrite = func(string) { once.Do(func() { _, whileHeld = r.svc.Start(t.Context(), episode) }) }
	req := r.request(pack)
	req.LeaveCrossSeeds = true

	record := r.run(req)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.ErrorIs(t, whileHeld, transfer.ErrClaimed, "the files of the episode are on their way while the pack moves")
	r.disk.onWrite = nil
	require.True(t, r.seeding(r.source.ID, episodeHash))
	moved := r.run(episode)
	require.Equal(t, transfer.StateDone, moved.State, moved.FailureReason)
}

func TestTransferKeepsTheFilesOfACrossSeedThatItLeavesInPlace(t *testing.T) {
	r := newRig(t)
	pack := newPack(t)
	r.seed(pack)
	episodeHash := r.seedEpisodeOf(pack, episode2)
	r.sync.SetHolds(r.store)
	user := qbittorrent.Actor{Kind: qbittorrent.ActorUser}
	changes := []qbittorrent.Change{{Kind: qbittorrent.ChangeSetLocation}, {Kind: qbittorrent.ChangeRenameFile}, {Kind: qbittorrent.ChangeDeleteWithFiles}}
	whileMoving := make([]error, len(changes))
	var once sync.Once
	r.disk.onWrite = func(string) {
		once.Do(func() {
			for i, change := range changes {
				whileMoving[i] = r.sync.CheckChange(t.Context(), r.source.ID, change.On([]string{episodeHash}), user)
			}
		})
	}
	req := r.request(pack)
	req.LeaveCrossSeeds = true

	record := r.run(req)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	for i, err := range whileMoving {
		require.ErrorIs(t, err, transfer.ErrClaimed, "%s moves or removes a file that the Transfer reads", changes[i].Kind)
	}
	for _, change := range changes {
		require.NoError(t, r.sync.CheckChange(t.Context(), r.source.ID, change.On([]string{episodeHash}), user), "the Transfer ended")
	}
}

func TestOneOfTwoTransfersThatLeaveEachOtherOnTheSourceStartsPostgresIntegration(t *testing.T) {
	t.Parallel()

	engines(t, func(t *testing.T, db *database.DB) {
		store := open(t, db)
		start := make(chan struct{})
		errs := make([]error, 2)
		var wg sync.WaitGroup
		for i, pair := range [][2]string{{"aaaa", "bbbb"}, {"bbbb", "aaaa"}} {
			wg.Go(func() {
				<-start
				errs[i] = store.Create(t.Context(), group(pair[0]), hashOf(pair[1]))
			})
		}
		close(start)
		wg.Wait()

		require.Equal(t, 1, countNil(errs), "two Transfers that leave each other on the source never both start: %v", errs)
		for _, err := range errs {
			if err != nil {
				require.ErrorIs(t, err, transfer.ErrClaimed)
			}
		}
		require.True(t, store.IsClaimed(source, hashOf("aaaa")))
		require.True(t, store.IsClaimed(source, hashOf("bbbb")), "the Transfer holds the cross-seed that it leaves")
	})
}

func countNil(errs []error) int {
	n := 0
	for _, err := range errs {
		if err == nil {
			n++
		}
	}
	return n
}
