// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"fmt"
	"path/filepath"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
)

func TestACompleteSeasonPackAcrossAFixTagIsChecked(t *testing.T) {
	tests := []struct {
		name            string
		episode         string
		episodeFile     string
		skipRecheck     bool
		reflink         bool
		partial         bool
		wantApplied     bool
		wantChecked     bool
		wantMessagePart string
	}{
		{name: "no fix tag skips the check", episode: "Cool.Show.S01E02.1080p.WEB.x264-GRP", wantApplied: true},
		{name: "a repack episode is checked on add", episode: "Cool.Show.S01E02.REPACK.1080p.WEB.x264-GRP", wantApplied: true, wantChecked: true, wantMessagePart: "recheck queued; a linked episode has a different REPACK"},
		{name: "a repack torrent with an untagged file is checked on add", episode: "Cool.Show.S01E02.REPACK.1080p.WEB.x264-GRP", episodeFile: "Cool.Show.S01E02.1080p.WEB.x264-GRP", wantApplied: true, wantChecked: true, wantMessagePart: "a linked episode has a different REPACK"},
		{name: "a reflink repack episode keeps the linked-file check", episode: "Cool.Show.S01E02.REPACK.1080p.WEB.x264-GRP", reflink: true, wantApplied: true, wantChecked: true, wantMessagePart: "a linked episode has a different REPACK"},
		{name: "a partial hardlink pack keeps the linked-file check", episode: "Cool.Show.S01E02.1080p.WEB.x264-GRP", partial: true, wantApplied: true, wantChecked: true},
		{name: "skip recheck names the repack, not an incomplete pack", episode: "Cool.Show.S01E02.REPACK.1080p.WEB.x264-GRP", skipRecheck: true, wantMessagePart: "a linked episode has a different REPACK"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			fix := newSeasonPackFixture(t)
			if tt.partial {
				fix = alignedSeasonPackFixture(t)
			}
			store := &stubSeasonPackRunStore{}
			mediaDir := t.TempDir()
			inst := &models.Instance{
				ID: 1, Name: "Instance1", IsActive: true,
				HasLocalFilesystemAccess: true,
				UseHardlinks:             !tt.reflink,
				UseReflinks:              tt.reflink,
				HardlinkBaseDir:          t.TempDir(),
			}
			names := []string{"Cool.Show.S01E01.1080p.WEB.x264-GRP", tt.episode, "Cool.Show.S01E03.1080p.WEB.x264-GRP", "Cool.Show.S01E04.1080p.WEB.x264-GRP"}
			if tt.partial {
				names = names[:3]
			}
			episodes := make([]qbt.Torrent, len(names))
			hashes := make([]string, len(names))
			for i, name := range names {
				hashes[i] = fmt.Sprintf("%040x", 0xe01+i)
				file := name
				if i == 1 {
					file = cmp.Or(tt.episodeFile, name)
				}
				episodes[i] = qbt.Torrent{Hash: hashes[i], Name: name, ContentPath: filepath.Join(mediaDir, file+".mkv"), Progress: 1}
			}
			writeEpisodeSources(t, episodes)

			sm := newMultiFakeSyncManager(map[int][]qbt.Torrent{inst.ID: episodes}, map[int]*models.Instance{inst.ID: inst})
			sm.files = seasonPackEpisodeFiles(t, fix.torrentData, hashes...)
			sm.files[hashes[1]] = qbt.TorrentFiles{{Name: cmp.Or(tt.episodeFile, tt.episode) + ".mkv", Size: sm.files[hashes[1]][0].Size}}
			settings := defaultSettings(true, 0.75)
			settings.settings.SkipRecheck = tt.skipRecheck
			settings.settings.SeasonPackSkipRepackCompare = true
			instanceStore := &fakeInstanceStore{instances: map[int]*models.Instance{inst.ID: inst}}
			settler := NewSettler(&settleFake{}, store)
			adds := &adderFake{serviceSync: &seasonPackSyncManager{fakeSyncManager: sm}}
			svc := testService(t, Parts{
				Settler:        settler,
				Settings:       settings,
				Instances:      instanceStore,
				Sync:           adds,
				SeasonPackRuns: store,
				BackendPool:    fsops.NewPool(instanceStore, &faultyLinkBackend{Backend: local.NewBackend(), reflink: tt.reflink}),
			})

			resp, err := svc.applySeasonPack(t.Context(), seasonPackRequest{name: fix.packName, torrentData: fix.torrentData})
			require.NoError(t, err)
			require.Equal(t, tt.wantApplied, resp.applied, resp.reason)
			require.Len(t, store.runs, 1)
			require.Contains(t, store.runs[0].Message, tt.wantMessagePart)
			if !tt.wantApplied {
				require.Equal(t, "skipped_recheck_fix_tag", store.runs[0].Reason)
				require.Equal(t, "skipped", store.runs[0].Status)
				require.Equal(t, runresult.SkippedRecheckFixTag, seasonPackRefusedStatus(resp.reason))
				require.NotContains(t, store.runs[0].Message, "incomplete")
				require.Empty(t, adds.added)
				return
			}

			require.Len(t, adds.added, 1)
			_, skipChecking := adds.added[0]["skip_checking"]
			require.Equal(t, !tt.wantChecked || tt.partial, skipChecking, "a partial pack is checked after the add")
			require.Equal(t, tt.wantChecked, adds.added[0]["stopped"] == "true")
			if tt.wantChecked {
				var queued *pendingResume
				select {
				case queued = <-settler.queue:
				default:
				}
				require.NotNil(t, queued)
				require.Equal(t, GateThreshold, queued.gate)
				require.Equal(t, !tt.partial, queued.verificationRequired)
				require.Len(t, queued.linkedPaths, len(names))
			}
		})
	}
}
