// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"path"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func TestTheOldestTorrentOfAGroupNamesItsFolderInABatch(t *testing.T) {
	for _, tc := range []struct {
		name             string
		batch            bool
		showAdded, added int64
		folder           string
	}{
		{name: "a batch with the show older", batch: true, showAdded: 100, added: 200, folder: "tv"},
		{name: "a batch with the cross-seed older", batch: true, showAdded: 200, added: 100, folder: "cross-seed/tv"},
		{name: "a batch of two torrents added in the same second", batch: true, showAdded: 100, added: 100},
		{name: "one Transfer of the newer cross-seed", showAdded: 100, added: 200, folder: "cross-seed/tv"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			s := newShow(t, showName)
			r.seed(s)
			crossSeed, crossSeedHash := crossSeedOf(t, s)
			r.src.Seed(crossSeed, r.srcPath())
			r.categoryAndTags(s.hash, "tv")
			r.categoryAndTags(crossSeedHash, "cross-seed/tv")
			r.src.Edit(s.hash, func(t *qbtstub.Torrent) { t.AddedOn = tc.showAdded })
			r.src.Edit(crossSeedHash, func(t *qbtstub.Torrent) { t.AddedOn = tc.added })

			if tc.batch {
				req := r.batch(crossSeedHash, s.hash)
				req.Placement = fromSource
				b := r.runBatch(req)
				require.Equal(t, 1, b.Transfers)
			} else {
				req := transfer.Request{SourceInstanceID: r.source.ID, Hash: crossSeedHash, TargetInstanceID: r.target.ID}
				req.Placement = fromSource
				record := r.run(req)
				require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			}

			folder := tc.folder
			if folder == "" {
				folder = map[bool]string{true: "tv", false: "cross-seed/tv"}[s.hash < crossSeedHash]
			}
			require.Equal(t, contents(s, path.Join(folder, showName)), tree(t, r.dstDir), "a tie goes to the lower hash, as with the representative")
			require.Equal(t, "tv", r.landedWith(r.dst, s.hash).category, "each torrent keeps its own category")
			require.Equal(t, "cross-seed/tv", r.landedWith(r.dst, crossSeedHash).category)
		})
	}
}
