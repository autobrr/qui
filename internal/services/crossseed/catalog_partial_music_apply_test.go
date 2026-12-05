// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"
)

func TestPartialMusicSearchToApplyLinkModes(t *testing.T) {
	t.Run("hardlink links matched audio and exact sidecar, leaves differing cover and log pending", func(t *testing.T) {
		res := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
			mode:        "hardlink",
			localName:   "Album [RED]",
			targetName:  "Album [OPS]",
			pieceLength: 16384,
			localSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
				{Path: []string{"02 - Dusk.flac"}, Size: 16384 * 4},
				{Path: []string{"exact.cue"}, Size: 16384},
				{Path: []string{"cover.jpg"}, Size: 500},
			},
			targetSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
				{Path: []string{"02 - Dusk.flac"}, Size: 16384 * 4},
				{Path: []string{"exact.cue"}, Size: 16384},
				{Path: []string{"cover.jpg"}, Size: 1200},
				{Path: []string{"album.log"}, Size: 300},
			},
		})
		require.NoError(t, res.applyErr)
		require.True(t, res.resp.Success, "%+v", res.resp.Results)
		require.Equal(t, "added_hardlink", res.resp.Results[0].Status)
		require.NotNil(t, res.backend.plan)
		require.Len(t, res.backend.plan.Files, 3)
		require.Len(t, res.svc.settler.queue, 1)
		queued := <-res.svc.settler.queue
		require.Equal(t, GateBudget, queued.gate)
		require.NotNil(t, queued.budgetBytes)
		require.Equal(t, int64(50<<20), *queued.budgetBytes)
		require.Contains(t, queued.linkedPaths, "Album [OPS]/01 - Dawn.flac")
		require.Contains(t, queued.linkedPaths, "Album [OPS]/exact.cue")
		require.NotContains(t, queued.linkedPaths, "Album [OPS]/cover.jpg")
		require.NotContains(t, queued.linkedPaths, "Album [OPS]/album.log")
	})

	t.Run("max auto-resume download keeps over-budget pending booklet paused", func(t *testing.T) {
		res := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
			mode:               "reflink",
			localName:          "Album [RED]",
			targetName:         "Album [OPS]",
			pieceLength:        16384,
			autoResumeBudgetMB: 1,
			localSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 50 << 20},
			},
			targetSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 50 << 20},
				{Path: []string{"Booklet.pdf"}, Size: 2 << 20},
			},
		})
		require.NoError(t, res.applyErr)
		require.True(t, res.resp.Success, "%+v", res.resp.Results)
		require.Len(t, res.svc.settler.queue, 1)
		res.sync.files[res.targetV1][0].Progress = 1
		res.sync.files[res.targetV1][0].Priority = 1
		res.sync.files[res.targetV1][1].Progress = 0
		res.sync.files[res.targetV1][1].Priority = 1
		queued := <-res.svc.settler.queue
		queued.addedAt = time.Now().Add(-time.Minute)
		targetHash := mustParseHash(t, res.targetV1)
		checking := qbt.Torrent{Hash: res.targetV1, State: qbt.TorrentStateCheckingDl}
		require.True(t, res.svc.settler.processPendingRecheckResume(t.Context(), 1, targetHash, queued, checking))
		overBudget := qbt.Torrent{Hash: res.targetV1, State: qbt.TorrentStatePausedDl, Progress: 0.96, AmountLeft: 2 << 20, Completed: 50 << 20}
		require.False(t, res.svc.settler.processPendingRecheckResume(t.Context(), 1, targetHash, queued, overBudget))
		require.NotContains(t, res.svc.settler.sync.(*settleScript).actions, "resume:"+targetHash.String())
	})

	t.Run("piece boundary check blocks hardlink on unaligned pending sidecar but reflink allows it", func(t *testing.T) {
		specsLocal := []partialMusicFileSpec{
			{Path: []string{"01 - Dawn.flac"}, Size: 20_000},
			{Path: []string{"cover.jpg"}, Size: 500},
		}
		specsTarget := []partialMusicFileSpec{
			{Path: []string{"01 - Dawn.flac"}, Size: 20_000},
			{Path: []string{"cover.jpg"}, Size: 900},
		}
		hl := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
			mode:        "hardlink",
			localName:   "Album [RED]",
			targetName:  "Album [OPS]",
			pieceLength: 16384,
			localSpecs:  specsLocal,
			targetSpecs: specsTarget,
		})
		require.NoError(t, hl.applyErr)
		require.False(t, hl.resp.Success)
		require.Equal(t, "skipped_unsafe_pieces", hl.resp.Results[0].Status)
		require.False(t, hl.sync.added)

		rl := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
			mode:        "reflink",
			localName:   "Album [RED]",
			targetName:  "Album [OPS]",
			pieceLength: 16384,
			localSpecs:  specsLocal,
			targetSpecs: specsTarget,
		})
		require.NoError(t, rl.applyErr)
		require.True(t, rl.resp.Success, "%+v", rl.resp.Results)
		require.Equal(t, "added_reflink", rl.resp.Results[0].Status)
		require.Len(t, rl.backend.plan.Files, 1)
	})

	t.Run("95 percent coverage floor skips giant target booklet PDF", func(t *testing.T) {
		res := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
			mode:              "reflink",
			localName:         "Album [RED]",
			targetName:        "Album [OPS]",
			pieceLength:       16384,
			skipPieceBoundary: true,
			localSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 100_000},
			},
			targetSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 100_000},
				{Path: []string{"Booklet.pdf"}, Size: 20_000},
			},
		})
		require.NoError(t, res.applyErr)
		require.False(t, res.resp.Success)
		require.Equal(t, "below_threshold", res.resp.Results[0].Status)
		require.False(t, res.sync.added)
	})

	t.Run("skip recheck refuses pending sidecar in link mode but allows spare local scans", func(t *testing.T) {
		refused := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
			mode:        "reflink",
			localName:   "Album [RED]",
			targetName:  "Album [OPS]",
			pieceLength: 16384,
			skipRecheck: true,
			localSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
			},
			targetSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
				{Path: []string{"album.log"}, Size: 200},
			},
		})
		require.NoError(t, refused.applyErr)
		require.False(t, refused.resp.Success)
		require.Equal(t, "skipped_recheck", refused.resp.Results[0].Status)

		allowed := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
			mode:        "hardlink",
			localName:   "Album [RED]",
			targetName:  "Album [OPS]",
			pieceLength: 16384,
			skipRecheck: true,
			localSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
				{Path: []string{"Booklet.pdf"}, Size: 300 << 20},
			},
			targetSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
			},
		})
		require.NoError(t, allowed.applyErr)
		require.True(t, allowed.resp.Success, "%+v", allowed.resp.Results)
		require.Equal(t, "added_hardlink", allowed.resp.Results[0].Status)
		require.Empty(t, allowed.svc.settler.queue)
	})

	t.Run("partial pool auto-joins when opted in", func(t *testing.T) {
		res := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
			mode:              "reflink",
			localName:         "Album [RED]",
			targetName:        "Album [OPS]",
			pieceLength:       16384,
			enablePartialPool: true,
			localSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
			},
			targetSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
				{Path: []string{"album.log"}, Size: 200},
			},
		})
		require.NoError(t, res.applyErr)
		require.True(t, res.resp.Success, "%+v", res.resp.Results)
		require.Equal(t, "added_reflink", res.resp.Results[0].Status)
		require.True(t, res.resp.Results[0].partialPoolPending)
		require.Empty(t, res.svc.settler.queue)
	})
}

func TestPartialMusicSearchToApplyRegularMode(t *testing.T) {
	t.Run("allows spare local scans with zero downloads", func(t *testing.T) {
		res := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
			mode:        "regular",
			localName:   "Album",
			targetName:  "Album",
			pieceLength: 16384,
			skipRecheck: true,
			localSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
				{Path: []string{"Booklet.pdf"}, Size: 300 << 20},
			},
			targetSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
			},
		})
		require.NoError(t, res.applyErr)
		require.True(t, res.resp.Success, "%+v", res.resp.Results)
		require.Equal(t, "added", res.resp.Results[0].Status)
		require.Empty(t, res.svc.settler.queue)
	})

	t.Run("allows brand-new non-colliding album.log with recheck and download budget", func(t *testing.T) {
		res := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
			mode:        "regular",
			localName:   "Album [RED]",
			targetName:  "Album [OPS]",
			pieceLength: 16384,
			startPaused: new(false),
			localSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
			},
			targetSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
				{Path: []string{"album.log"}, Size: 400},
			},
		})
		require.NoError(t, res.applyErr)
		require.True(t, res.resp.Success, "%+v", res.resp.Results)
		require.Equal(t, "added", res.resp.Results[0].Status)
		require.Equal(t, "true", res.sync.addTorrentOpts["paused"])
		require.Len(t, res.svc.settler.queue, 1)
		queued := <-res.svc.settler.queue
		require.Equal(t, GateBudget, queued.gate)
		require.Contains(t, res.sync.bulkActions, "rename:Album [OPS]->Album [RED]")
	})

	t.Run("refuses colliding same-name differing-size cover.jpg across same folder, renamed folder, and case differences", func(t *testing.T) {
		for _, tc := range []struct {
			name       string
			localName  string
			targetName string
			localCover string
		}{
			{"same folder", "Album", "Album", "cover.jpg"},
			{"renamed root folder", "Album [RED]", "Album [OPS]", "cover.jpg"},
			{"case-insensitive collision", "Album [RED]", "Album [OPS]", "Cover.JPG"},
		} {
			t.Run(tc.name, func(t *testing.T) {
				res := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
					mode:        "regular",
					localName:   tc.localName,
					targetName:  tc.targetName,
					pieceLength: 16384,
					localSpecs: []partialMusicFileSpec{
						{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
						{Path: []string{tc.localCover}, Size: 500},
					},
					targetSpecs: []partialMusicFileSpec{
						{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
						{Path: []string{"cover.jpg"}, Size: 1200},
					},
				})
				require.NoError(t, res.applyErr)
				require.False(t, res.resp.Success)
				require.Equal(t, "requires_hardlink_reflink", res.resp.Results[0].Status)
				require.Contains(t, res.resp.Results[0].Message, "hardlink or reflink mode")
				require.False(t, res.sync.added)
			})
		}
	})

	t.Run("renamed tracks align pending album.log into existing folder and refuse colliding cover.jpg", func(t *testing.T) {
		ok := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
			mode:        "regular",
			localName:   "Album [RED]",
			targetName:  "Album [OPS]",
			pieceLength: 16384,
			localSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn Original.flac"}, Size: 16384 * 4},
			},
			targetSpecs: []partialMusicFileSpec{
				{Path: []string{"01. Dawn Renamed.flac"}, Size: 16384 * 4},
				{Path: []string{"album.log"}, Size: 400},
			},
		})
		require.NoError(t, ok.applyErr)
		require.True(t, ok.resp.Success, "%+v", ok.resp.Results)
		require.Contains(t, ok.sync.bulkActions, "rename:Album [OPS]/01. Dawn Renamed.flac->Album [RED]/01 - Dawn Original.flac")
		require.Contains(t, ok.sync.bulkActions, "rename:Album [OPS]/album.log->Album [RED]/album.log")

		blocked := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
			mode:        "regular",
			localName:   "Album [RED]",
			targetName:  "Album [OPS]",
			pieceLength: 16384,
			localSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn Original.flac"}, Size: 16384 * 4},
				{Path: []string{"cover.jpg"}, Size: 500},
			},
			targetSpecs: []partialMusicFileSpec{
				{Path: []string{"01. Dawn Renamed.flac"}, Size: 16384 * 4},
				{Path: []string{"cover.jpg"}, Size: 1200},
			},
		})
		require.NoError(t, blocked.applyErr)
		require.False(t, blocked.resp.Success)
		require.Equal(t, "requires_hardlink_reflink", blocked.resp.Results[0].Status)
		require.False(t, blocked.sync.added)
	})

	t.Run("protects paired tracks from tag-fix overwrite on regular resume", func(t *testing.T) {
		res := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
			mode:        "regular",
			localName:   "Album [RED]",
			targetName:  "Album [OPS]",
			pieceLength: 16384,
			localSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
				{Path: []string{"02 - Dusk.flac"}, Size: 16384 * 4},
			},
			targetSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
				{Path: []string{"02 - Dusk.flac"}, Size: 16384 * 4},
				{Path: []string{"album.log"}, Size: 400},
			},
		})
		require.NoError(t, res.applyErr)
		require.True(t, res.resp.Success, "%+v", res.resp.Results)
		require.Len(t, res.svc.settler.queue, 1)
		queued := <-res.svc.settler.queue
		require.Contains(t, queued.linkedPaths, "Album [RED]/01 - Dawn.flac")
		require.Contains(t, queued.linkedPaths, "Album [RED]/02 - Dusk.flac")
		res.sync.files[res.targetV1] = qbt.TorrentFiles{
			{Index: 0, Name: "Album [RED]/01 - Dawn.flac", Size: 16384 * 4, Progress: 0.75, Priority: 1, PieceRange: []int{0, 3}},
			{Index: 1, Name: "Album [RED]/02 - Dusk.flac", Size: 16384 * 4, Progress: 1, Priority: 1, PieceRange: []int{4, 7}},
			{Index: 2, Name: "Album [RED]/album.log", Size: 400, Progress: 0, Priority: 1, PieceRange: []int{8, 8}},
		}
		res.sync.pieces[res.targetV1] = []qbt.PieceState{
			qbt.PieceStateNotDownloadYet,
			qbt.PieceStateAlreadyDownloaded,
			qbt.PieceStateAlreadyDownloaded,
			qbt.PieceStateAlreadyDownloaded,
			qbt.PieceStateAlreadyDownloaded,
			qbt.PieceStateAlreadyDownloaded,
			qbt.PieceStateAlreadyDownloaded,
			qbt.PieceStateAlreadyDownloaded,
			qbt.PieceStateNotDownloadYet,
		}
		settler := NewSettler(res.sync, nil)
		queued.addedAt = time.Now().Add(-time.Minute)
		targetHash := mustParseHash(t, res.targetV1)
		checking := qbt.Torrent{Hash: res.targetV1, State: qbt.TorrentStateCheckingDl}
		require.True(t, settler.processPendingRecheckResume(t.Context(), 1, targetHash, queued, checking))
		underBudget := qbt.Torrent{Hash: res.targetV1, State: qbt.TorrentStatePausedDl, Progress: 0.87, AmountLeft: 16384 + 400, Completed: 16384 * 7}
		require.False(t, settler.processPendingRecheckResume(t.Context(), 1, targetHash, queued, underBudget))
		require.Equal(t, "Album [RED]/01 - Dawn.flac", queued.blockedLinkedFile)
		require.NotContains(t, res.sync.bulkActions, "resume:"+targetHash.String())
	})

	t.Run("refuses pending sidecar colliding with a sibling torrent in the same save path", func(t *testing.T) {
		res := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
			mode:        "regular",
			localName:   "Album [RED]",
			targetName:  "Album [OPS]",
			pieceLength: 16384,
			localSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
			},
			targetSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
				{Path: []string{"album.log"}, Size: 5120},
			},
			siblingFiles: qbt.TorrentFiles{
				{Index: 0, Name: "Album [RED]/01 - Dawn.flac", Size: 16384 * 4, Progress: 1},
				{Index: 1, Name: "Album [RED]/album.log", Size: 5000, Progress: 1},
			},
		})
		require.NoError(t, res.applyErr)
		require.False(t, res.resp.Success)
		require.Equal(t, "requires_hardlink_reflink", res.resp.Results[0].Status)
		require.False(t, res.sync.added)
	})
}
