// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"errors"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/crossseed/runresult"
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
		require.Equal(t, runresult.AddedHardlink, res.resp.Results[0].Status)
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
		require.Equal(t, runresult.UnsafePieces, hl.resp.Results[0].Status)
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
		require.Equal(t, runresult.AddedReflink, rl.resp.Results[0].Status)
		require.Len(t, rl.backend.plan.Files, 1)
	})
}

func TestPartialMusicSearchToApplyRegularMode(t *testing.T) {
	t.Run("refuses case-insensitive colliding cover.jpg across renamed root folder", func(t *testing.T) {
		res := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
			mode:        "regular",
			localName:   "Album [RED]",
			targetName:  "Album [OPS]",
			pieceLength: 16384,
			localSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
				{Path: []string{"Cover.JPG"}, Size: 500},
			},
			targetSpecs: []partialMusicFileSpec{
				{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
				{Path: []string{"cover.jpg"}, Size: 1200},
			},
		})
		require.NoError(t, res.applyErr)
		require.False(t, res.resp.Success)
		require.Equal(t, runresult.RequiresLinkMode, res.resp.Results[0].Status)
		require.Contains(t, res.resp.Results[0].Message, "hardlink or reflink mode")
		require.False(t, res.sync.added)
	})

	t.Run("renamed tracks align pending album.log into existing folder", func(t *testing.T) {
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

	t.Run("refuses pending sidecar colliding with or unverifiable against a sibling torrent", func(t *testing.T) {
		for _, tc := range []struct {
			name            string
			saveSubdir      string
			contentSub      string
			staleContentSub string
			omitFiles       bool
			emptyPaths      bool
			rawUpperHash    bool
			files           qbt.TorrentFiles
			wantSuccess     bool
		}{
			{
				name: "same save path",
				files: qbt.TorrentFiles{
					{Index: 0, Name: "Album [RED]/01 - Dawn.flac", Size: 16384 * 4, Progress: 1},
					{Index: 1, Name: "Album [RED]/album.log", Size: 5000, Progress: 1},
				},
			},
			{
				name:       "nested save path resolving to same file",
				saveSubdir: "Album [RED]",
				contentSub: "Album [RED]/album.log",
				files: qbt.TorrentFiles{
					{Index: 0, Name: "album.log", Size: 5000, Progress: 1},
				},
			},
			{
				name:       "sibling owns pending sidecar at pre-alignment incoming path",
				contentSub: "Album [OPS]",
				files: qbt.TorrentFiles{
					{Index: 0, Name: "Album [OPS]/album.log", Size: 5000, Progress: 1},
				},
			},
			{
				name:            "stale cached ContentPath refreshed via fresh refs",
				staleContentSub: "Old Folder",
				files: qbt.TorrentFiles{
					{Index: 0, Name: "Album [RED]/album.log", Size: 5000, Progress: 1},
				},
			},
			{
				name:       "sibling with empty save and content path fails closed",
				emptyPaths: true,
			},
			{
				name:      "overlapping sibling with omitted file list fails closed",
				omitFiles: true,
			},
			{
				name:         "non-colliding sibling in same folder with raw uppercase hash key succeeds",
				rawUpperHash: true,
				files: qbt.TorrentFiles{
					{Index: 0, Name: "Album [RED]/01 - Dawn.flac", Size: 16384 * 4, Progress: 1},
				},
				wantSuccess: true,
			},
			{
				name:        "unrelated sibling in another folder is skipped without reading files",
				contentSub:  "Other Album",
				omitFiles:   true,
				wantSuccess: true,
			},
		} {
			t.Run(tc.name, func(t *testing.T) {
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
					siblingSaveSubdir:      tc.saveSubdir,
					siblingContentSub:      tc.contentSub,
					siblingStaleContentSub: tc.staleContentSub,
					siblingOmitFiles:       tc.omitFiles,
					siblingEmptyPaths:      tc.emptyPaths,
					siblingRawUpperHash:    tc.rawUpperHash,
					siblingFiles:           tc.files,
				})
				require.NoError(t, res.applyErr)
				if tc.wantSuccess {
					require.True(t, res.resp.Success, "%+v", res.resp.Results)
					require.Equal(t, runresult.Added, res.resp.Results[0].Status)
					return
				}
				require.False(t, res.resp.Success)
				require.Equal(t, runresult.RequiresLinkMode, res.resp.Results[0].Status)
				require.False(t, res.sync.added)
			})
		}
	})

	t.Run("stats pending sidecar paths on disk when filesystem access is available", func(t *testing.T) {
		for _, tc := range []struct {
			name        string
			targetSide  []string
			diskFiles   []string
			symlinkDirs []string
			noFS        bool
			lstatErr    error
			wantSuccess bool
		}{
			{
				name:       "untracked file at aligned destination refuses",
				targetSide: []string{"album.log"},
				diskFiles:  []string{"Album [RED]/album.log"},
			},
			{
				name:       "untracked file at pre-alignment incoming path refuses",
				targetSide: []string{"album.log"},
				diskFiles:  []string{"Album [OPS]/album.log"},
			},
			{
				name:        "symlinked ancestor directory refuses",
				targetSide:  []string{"Scans", "booklet.pdf"},
				symlinkDirs: []string{"Album [RED]/Scans"},
			},
			{
				name:       "stat error fails closed",
				targetSide: []string{"album.log"},
				lstatErr:   errors.New("permission denied"),
			},
			{
				name:        "instance without filesystem access falls back to torrent inventory",
				targetSide:  []string{"album.log"},
				diskFiles:   []string{"Album [RED]/album.log"},
				noFS:        true,
				wantSuccess: true,
			},
		} {
			t.Run(tc.name, func(t *testing.T) {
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
						{Path: tc.targetSide, Size: 5120},
					},
					untrackedDiskFiles: tc.diskFiles,
					symlinkDirPaths:    tc.symlinkDirs,
					noFilesystemAccess: tc.noFS,
					lstatErr:           tc.lstatErr,
				})
				require.NoError(t, res.applyErr)
				if tc.wantSuccess {
					require.True(t, res.resp.Success, "%+v", res.resp.Results)
					require.Equal(t, runresult.Added, res.resp.Results[0].Status)
					return
				}
				require.False(t, res.resp.Success)
				require.Equal(t, runresult.RequiresLinkMode, res.resp.Results[0].Status)
				require.False(t, res.sync.added)
			})
		}
	})
}

func TestPartialMusicSizeOnlyRecheckPolicy(t *testing.T) {
	t.Run("zero-download audio match checks without skip checking under skip recheck and stays paused below 100%", func(t *testing.T) {
		for _, mode := range []string{"regular", "hardlink", "reflink"} {
			t.Run(mode, func(t *testing.T) {
				res := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
					mode:        mode,
					localName:   "Album [RED]",
					targetName:  "Album [OPS]",
					pieceLength: 16384,
					skipRecheck: true,
					localSpecs: []partialMusicFileSpec{
						{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
						{Path: []string{"cover.jpg"}, Size: 500},
					},
					targetSpecs: []partialMusicFileSpec{
						{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
					},
				})
				require.NoError(t, res.applyErr)
				require.True(t, res.resp.Success, "%+v", res.resp.Results)
				require.True(t, res.sync.added)
				require.Equal(t, "true", res.sync.addTorrentOpts["paused"])
				require.NotContains(t, res.sync.addTorrentOpts, "skip_checking")
				require.Len(t, res.svc.settler.queue, 1)
				queued := <-res.svc.settler.queue
				require.NotNil(t, queued.recheck)
				require.Same(t, queued.recheck, res.resp.Results[0].recheck)
				require.Equal(t, GateComplete, queued.gate)
				require.NotNil(t, queued.budgetBytes)
				require.Zero(t, *queued.budgetBytes)

				settler := NewSettler(res.sync, nil)
				queued.addedAt = time.Now().Add(-time.Minute)
				targetHash := mustParseHash(t, res.targetV1)
				checking := qbt.Torrent{Hash: res.targetV1, State: qbt.TorrentStateCheckingDl}
				require.True(t, settler.processPendingRecheckResume(t.Context(), 1, targetHash, queued, checking))
				belowFull := qbt.Torrent{Hash: res.targetV1, State: qbt.TorrentStatePausedDl, Progress: 0.99, AmountLeft: 16384, Completed: 16384 * 3}
				require.False(t, settler.processPendingRecheckResume(t.Context(), 1, targetHash, queued, belowFull))
				require.NotContains(t, res.sync.bulkActions, "resume:"+targetHash.String())
			})
		}
	})

	t.Run("audio match with pending files is still refused by skip recheck", func(t *testing.T) {
		for _, mode := range []string{"regular", "hardlink", "reflink"} {
			t.Run(mode, func(t *testing.T) {
				res := runPartialMusicSearchToApply(t, partialMusicReplayConfig{
					mode:        mode,
					localName:   "Album [RED]",
					targetName:  "Album [OPS]",
					pieceLength: 16384,
					skipRecheck: true,
					localSpecs: []partialMusicFileSpec{
						{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
					},
					targetSpecs: []partialMusicFileSpec{
						{Path: []string{"01 - Dawn.flac"}, Size: 16384 * 4},
						{Path: []string{"album.log"}, Size: 400},
					},
				})
				require.NoError(t, res.applyErr)
				require.False(t, res.resp.Success)
				require.Equal(t, runresult.SkippedRecheck, res.resp.Results[0].Status)
				require.False(t, res.sync.added)
			})
		}
	})
}
