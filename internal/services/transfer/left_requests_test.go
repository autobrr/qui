// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/filesmanager"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/pkg/infohash"
)

func newCountedLeftRig(t *testing.T) *rig {
	t.Helper()
	r := newLeftRig(t, func(c *transfer.Config) { c.SnapshotAge = 2500 * time.Millisecond })
	r.sync.SetFilesManager(filesmanager.NewService(r.db))
	return r
}

func (r *rig) requestsOf(run func()) (requests, []string) {
	r.t.Helper()
	r.readBoth()
	before, writes := r.readsOfQBittorrent(), len(r.dst.WriteLog())
	run()
	return r.since(before), r.dst.WriteLog()[writes:]
}

func TestATransferThatLeavesALinkedCrossSeedSendsTheRequestsOfDevelopWithTheFileListCache(t *testing.T) {
	target := map[string]int{"total": 12, "app/webapiVersion": 4, "sync/maindata": 4, "app/preferences": 1, "torrents/files": 1}
	source := func(total, syncs, files int) map[string]int {
		return map[string]int{"total": total, "app/webapiVersion": syncs, "sync/maindata": syncs, "torrents/export": 2, "torrents/files": files}
	}
	for _, tc := range []struct {
		after  transfer.After
		cached bool
		want   requests
	}{
		{after: transfer.AfterRemoveWithFiles, cached: true, want: requests{source(31, 9, 9), target}},
		{after: transfer.AfterKeepFiles, cached: true, want: requests{source(30, 9, 8), target}},
		{after: transfer.AfterKeepSeeding, cached: true, want: requests{source(24, 7, 8), target}},
		{after: transfer.AfterKeepStopped, cached: true, want: requests{source(27, 8, 8), target}},
		// Without qui's file-list cache, a Transfer that keeps the source torrent
		// reads the file lists of the cross-seeds once more at its end, to find the
		// linked ones that stay: 3 reads on the source and 1 on the target.
		{after: transfer.AfterKeepSeeding, want: requests{source(28, 7, 12),
			map[string]int{"total": 13, "app/webapiVersion": 4, "sync/maindata": 4, "app/preferences": 1, "torrents/files": 2}}},
	} {
		t.Run(fmt.Sprintf("%s cached %v", tc.after, tc.cached), func(t *testing.T) {
			r := newLeftRig(t, func(c *transfer.Config) { c.SnapshotAge = 2500 * time.Millisecond })
			if tc.cached {
				r.sync.SetFilesManager(filesmanager.NewService(r.db))
			}
			pack := newPack(t)
			r.seed(pack)
			crossSeed := r.seedLinkedEpisode(pack)

			got, writes := r.requestsOf(func() { r.movePackAndLeave(pack, tc.after) })

			require.NotEmpty(t, r.store.LeftCrossSeeds(r.source.ID, mustParse(t, crossSeed)))
			require.Equal(t, tc.want, got)
			require.Equal(t, []string{"torrents/add", "torrents/start"}, writes)
		})
	}
}

func TestALaterTransferOfALeftCrossSeedChecksTheLinksWithOneHelperTorrent(t *testing.T) {
	for _, tc := range []struct {
		name   string
		entry  bool
		want   requests
		writes []string
	}{
		{name: "without an entry, as on develop", want: requests{
			source: map[string]int{"total": 24, "app/webapiVersion": 7, "sync/maindata": 7, "torrents/export": 2, "torrents/files": 6},
			target: map[string]int{"total": 11, "app/webapiVersion": 4, "sync/maindata": 4, "torrents/files": 1},
		}, writes: []string{"torrents/add", "torrents/start"}},
		{name: "with an entry", entry: true, want: requests{
			source: map[string]int{"total": 18, "app/webapiVersion": 5, "sync/maindata": 5, "torrents/export": 2, "torrents/files": 4},
			target: map[string]int{"total": 16, "app/webapiVersion": 5, "sync/maindata": 5, "torrents/files": 1},
		}, writes: []string{"torrents/add", "torrents/delete", "torrents/add", "torrents/start"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newCountedLeftRig(t)
			pack := newPack(t)
			r.seed(pack)
			crossSeed := r.seedLinkedEpisode(pack)
			r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
			if !tc.entry {
				require.NoError(t, r.store.ForgetLeft(t.Context(), r.source.ID, []infohash.Hash{mustParse(t, crossSeed)}))
			}

			got, writes := r.requestsOf(func() {
				record := r.run(r.laterRequest(crossSeed))
				require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			})

			require.Equal(t, tc.want, got)
			require.Equal(t, tc.writes, writes)
			pieces := 0
			if tc.entry {
				pieces = 1
			}
			require.Equal(t, pieces, r.dst.Calls("torrents/pieceStates"), "the helper torrent reads its piece states once")
		})
	}
}
