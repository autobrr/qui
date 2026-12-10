// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"fmt"
	"maps"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/filesmanager"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/pkg/infohash"
)

func (r *rig) requestsOf(run func()) (requests, []string) {
	r.t.Helper()
	r.readBoth()
	before, writes := r.countFromHere(), len(r.dst.WriteLog())
	run()
	return r.since(before), r.dst.WriteLog()[writes:]
}

func TestATransferThatLeavesALinkedCrossSeedSendsTheRequestsOfDevelop(t *testing.T) {
	side := func(total, syncs, files int, more map[string]int) map[string]int {
		counts := map[string]int{"total": total, "app/webapiVersion": syncs, "sync/maindata": syncs, "torrents/files": files}
		maps.Copy(counts, more)
		return counts
	}
	export, prefs := map[string]int{"torrents/export": 2}, map[string]int{"app/preferences": 1}
	for _, tc := range []struct {
		after  transfer.After
		cached bool
		want   requests
	}{
		{after: transfer.AfterRemoveWithFiles, cached: true, want: requests{side(31, 9, 9, export), side(12, 4, 1, prefs)}},
		{after: transfer.AfterKeepFiles, cached: true, want: requests{side(30, 9, 8, export), side(12, 4, 1, prefs)}},
		{after: transfer.AfterKeepSeeding, cached: true, want: requests{side(24, 7, 8, export), side(12, 4, 1, prefs)}},
		{after: transfer.AfterKeepStopped, cached: true, want: requests{side(27, 8, 8, export), side(12, 4, 1, prefs)}},
		{after: transfer.AfterRemoveWithFiles, want: requests{side(37, 9, 15, export), side(13, 4, 2, prefs)}},
		{after: transfer.AfterKeepFiles, want: requests{side(33, 9, 11, export), side(12, 4, 1, prefs)}},
		{after: transfer.AfterKeepSeeding, want: requests{side(27, 7, 11, export), side(12, 4, 1, prefs)}},
		{after: transfer.AfterKeepStopped, want: requests{side(30, 8, 11, export), side(12, 4, 1, prefs)}},
	} {
		t.Run(fmt.Sprintf("%s cached %v", tc.after, tc.cached), func(t *testing.T) {
			r := newLeftRig(t, func(c *transfer.Config) { c.SnapshotAge = time.Hour })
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
	side := func(total, syncs, files int, more map[string]int) map[string]int {
		counts := map[string]int{"total": total, "app/webapiVersion": syncs, "sync/maindata": syncs, "torrents/files": files}
		maps.Copy(counts, more)
		return counts
	}
	export := map[string]int{"torrents/export": 2}
	copied := []string{"torrents/add", "torrents/start"}
	linked := []string{"torrents/add", "torrents/delete", "torrents/add", "torrents/start"}
	for _, tc := range []struct {
		name          string
		entry, cached bool
		want          requests
		writes        []string
	}{
		{name: "without an entry, as develop leaves it", cached: true, want: requests{side(24, 7, 6, export), side(11, 4, 1, nil)}, writes: copied},
		{name: "with an entry", entry: true, cached: true, want: requests{side(18, 5, 4, export), side(16, 5, 1, nil)}, writes: linked},
		{name: "without an entry or a file-list cache, as develop leaves it", want: requests{side(25, 7, 7, export), side(13, 4, 3, nil)}, writes: copied},
		{name: "with an entry and no file-list cache", entry: true, want: requests{side(19, 5, 5, export), side(19, 5, 4, nil)}, writes: linked},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newLeftRig(t, func(c *transfer.Config) { c.SnapshotAge = time.Hour })
			if tc.cached {
				r.sync.SetFilesManager(filesmanager.NewService(r.db))
			}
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

func TestATransferBatchOfLeftCrossSeedsReadsTheFilesOfTheMovedTorrentOnce(t *testing.T) {
	for _, entry := range []bool{false, true} {
		t.Run(fmt.Sprintf("entries %t", entry), func(t *testing.T) {
			r := newLeftRig(t, func(c *transfer.Config) { c.SnapshotAge = time.Hour })
			files := make([]qbtstub.ContentFile, 40)
			for i := range files {
				files[i] = qbtstub.ContentFile{Path: fmt.Sprintf("Show.S01E%02d.mkv", i+1), Data: numbered(fmt.Sprintf("E%02d", i+1), 20+i)}
			}
			pack := packOf(t, files...)
			r.seed(pack)
			crossSeeds := make([]string, len(files))
			for i, f := range files {
				crossSeeds[i] = r.seedCrossSeedIn(fmt.Sprintf("links%02d", i), map[string]string{f.Path: r.packFile(f.Path)}, f)
			}
			r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
			if !entry {
				require.NoError(t, r.store.ForgetLeft(t.Context(), r.source.ID, infohash.ParseAll(crossSeeds)))
			}
			req := r.batch(crossSeeds...)
			req.Placement.SavePath = transfer.Given(filepath.Join(r.dstDir, "cross-seeds"))
			r.sync.SetFilesManager(filesmanager.NewService(r.db))
			before := r.dst.FileListReads(pack.hash)

			b := r.runBatch(req)

			require.Equal(t, 40, b.Transfers)
			require.Equal(t, 1, r.dst.FileListReads(pack.hash)-before, "the batch reads the files of the moved torrent once, as on develop")
			require.Equal(t, entry, sameFile(t, filepath.Join(r.dstDir, "cross-seeds", showName, files[39].Path), r.moved(files[39].Path)))
		})
	}
}
