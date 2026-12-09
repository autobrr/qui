// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/pkg/infohash"
)

const skippedCheck = "Proof: every file on homelab is the same file as on seedbox, where the torrent is complete, so qui skipped the check."

func (r *rig) linkOnTarget(s show) {
	r.t.Helper()
	require.NoError(r.t, os.MkdirAll(filepath.Join(r.dstDir, showName), 0o755))
	for name := range s.files {
		require.NoError(r.t, os.Link(filepath.Join(r.srcDir, showName, name), filepath.Join(r.dstDir, showName, name)))
	}
}

func (r *rig) checksOnTarget(record *transfer.Record) int {
	r.t.Helper()
	helpers, err := r.store.HelpersOf(r.t.Context(), transfer.OwnerTransfer, record.ID)
	require.NoError(r.t, err)
	return len(helpers)
}

func stepNames(record *transfer.Record) []string {
	names := make([]string, 0, len(record.Steps))
	for _, step := range record.Steps {
		names = append(names, step.Name)
	}
	return names
}

func TestTransferSkipsTheCheckWhenEveryFileIsTheSameFileAsOnTheSource(t *testing.T) {
	for _, tc := range []struct {
		name   string
		way    transfer.Way
		noCopy bool
		want   requests
	}{
		{name: "hardlinks", way: transfer.WayLocal, want: requests{
			source: map[string]int{"total": 19, "app/webapiVersion": 5, "sync/maindata": 5, "torrents/export": 2, "torrents/files": 5},
			target: map[string]int{"total": 15, "app/webapiVersion": 5, "sync/maindata": 5, "app/preferences": 1, "torrents/files": 2},
		}},
		{name: "no copy", way: transfer.WayNone, noCopy: true, want: requests{
			source: map[string]int{"total": 17, "app/webapiVersion": 5, "sync/maindata": 5, "torrents/export": 2, "torrents/files": 3},
			target: map[string]int{"total": 13, "app/webapiVersion": 5, "sync/maindata": 5, "torrents/files": 1},
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRigOn(t, onDisk, onDisk)
			s := newPack(t)
			r.seed(s)
			req := r.request(s)
			if tc.noCopy {
				req.Placement.SavePath = transfer.Given(r.srcDir)
			}
			r.readBoth()
			before := r.readsOfQBittorrent()

			record := r.run(req)

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Equal(t, tc.way, record.Way)
			require.Contains(t, logOf(record), skippedCheck)
			require.Zero(t, r.checksOnTarget(record), "no helper torrent checks the files")
			require.NotContains(t, stepNames(record), "check on the target")
			require.NotContains(t, stepNames(record), "check the files on the target")
			require.Equal(t, []string{"torrents/add", "torrents/start"}, r.dst.WriteLog())
			seeding, err := r.sync.GetTorrentRefsFresh(t.Context(), r.target.ID, qbittorrent.TorrentRefFilter{Hashes: infohash.ParseAll([]string{s.hash})})
			require.NoError(t, err)
			require.Len(t, seeding, 1)
			require.Equal(t, "stalledUP", string(seeding[0].State))
			require.Equal(t, tc.want, r.since(before))
		})
	}
}

func TestTransferChecksAFileThatIsNotProvenTheSameFileAsOnTheSource(t *testing.T) {
	for _, tc := range []struct {
		name           string
		source, target side
		way            transfer.Way
		forced         transfer.Way
		files          func(r *rig, s show)
	}{
		{name: "one file is another file with the same bytes", source: onDisk, target: onDisk, way: transfer.WayLocal,
			files: func(r *rig, s show) { r.placeOnTarget(map[string][]byte{episode2: s.files[episode2]}) }},
		{name: "a copy over SFTP from a source whose file identity qui does not trust", source: overSFTP, target: onDisk, way: transfer.WaySFTP,
			files: func(r *rig, s show) { r.linkOnTarget(s) }},
		{name: "a forced BitTorrent copy", source: onDisk, target: onDisk, way: transfer.WayBitTorrent, forced: transfer.WayBitTorrent,
			files: func(r *rig, s show) { r.linkOnTarget(s) }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRigOn(t, tc.source, tc.target)
			s := newPack(t)
			r.seed(s)
			tc.files(r, s)
			req := r.request(s)
			req.Options.ForcedWay = tc.forced

			record := r.run(req)

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Equal(t, tc.way, record.Way)
			require.NotContains(t, logOf(record), "skipped the check")
			require.Equal(t, 1, r.checksOnTarget(record), "a helper torrent checks the files on the target")
			require.Contains(t, stepNames(record), "check the files on the target")
			require.True(t, r.dst.Has(s.hash))
		})
	}
}

func TestTransferDoesNotSkipTheCheckForASourceThatIsNotComplete(t *testing.T) {
	for _, tc := range []struct {
		name   string
		change func(r *rig, s show)
	}{
		{name: "qBittorrent finds missing pieces", change: func(r *rig, s show) {
			r.src.HashCheck, r.src.CheckSyncs = true, 1
			require.NoError(t, os.WriteFile(filepath.Join(r.srcDir, showName, episode2), numbered("e02", len(s.files[episode2])), 0o600))
		}},
		{name: "qBittorrent checks the torrent", change: func(r *rig, _ show) { r.src.CheckSyncs = 1000 }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRigOn(t, onDisk, onDisk)
			s := newPack(t)
			r.seed(s)
			tc.change(r, s)
			require.NoError(t, r.sync.BulkAction(t.Context(), r.source.ID, []string{s.hash}, "recheck"))

			record := r.run(r.request(s))

			require.Equal(t, transfer.WayLocal, record.Way)
			require.Equal(t, transfer.StateFailed, record.State)
			require.Equal(t, "Only complete torrents can move, and "+showName+" is not complete.", record.FailureReason)
			require.NotContains(t, logOf(record), "skipped the check")
			require.False(t, r.dst.Has(s.hash))
			require.Zero(t, r.dst.Writes("torrents/add"))
		})
	}
}
