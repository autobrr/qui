// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

var vanishes = map[string]func(*qbtstub.Torrent){
	"before qui reads its files": func(t *qbtstub.Torrent) { t.NoFileList, t.NoExport = true, true },
	"before qui exports it":      func(t *qbtstub.Torrent) { t.NoExport = true },
}

func TestACrossSeedThatVanishesWhileQuiPlansIsSkipped(t *testing.T) {
	for name, vanish := range vanishes {
		t.Run(name, func(t *testing.T) {
			r := newRig(t)
			pack := newPack(t)
			r.seed(pack)
			crossSeed := r.seedEpisodeOf(pack, episode2)
			r.readBoth()
			r.src.Edit(crossSeed, vanish)

			preview, err := r.svc.Preview(t.Context(), r.request(pack))
			require.NoError(t, err)
			require.Len(t, preview.Members, 1)

			record := r.run(r.request(pack))
			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Equal(t, []string{pack.hash}, memberHashes(record))
		})
	}
}

func TestABatchFinishesWhenACrossSeedVanishesWhileQuiPlans(t *testing.T) {
	for name, vanish := range vanishes {
		t.Run(name, func(t *testing.T) {
			r := newRig(t)
			pack := newPack(t)
			r.seed(pack)
			crossSeed := r.seedEpisodeOf(pack, episode2)
			r.readBoth()
			r.src.Edit(crossSeed, vanish)

			b := r.runBatch(r.batch(pack.hash))

			require.Equal(t, 1, b.Transfers)
			require.Empty(t, b.Skipped)
			require.Equal(t, transfer.StateDone, r.transfers()[0].State)
		})
	}
}

func TestAFileListThatQBittorrentCannotReadStillStopsThePlan(t *testing.T) {
	r := newRig(t)
	pack := newPack(t)
	r.seed(pack)
	crossSeed := r.seedEpisodeOf(pack, episode2)
	r.readBoth()
	r.src.Edit(crossSeed, func(t *qbtstub.Torrent) { t.FileListFail = true })

	_, err := r.svc.Preview(t.Context(), r.request(pack))

	require.ErrorContains(t, err, "read the file list of torrent "+crossSeed)
	require.ErrorContains(t, err, "500")
}
