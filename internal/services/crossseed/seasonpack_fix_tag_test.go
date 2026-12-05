// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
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
		wantApplied     bool
		wantChecked     bool
		wantMessagePart string
	}{
		{name: "no fix tag skips the check", episode: "Cool.Show.S01E02.1080p.WEB.x264-GRP", wantApplied: true},
		{name: "a repack episode is checked on add", episode: "Cool.Show.S01E02.REPACK.1080p.WEB.x264-GRP", wantApplied: true, wantChecked: true, wantMessagePart: "recheck queued; a linked episode has a different REPACK"},
		{name: "a repack torrent with an untagged file is checked on add", episode: "Cool.Show.S01E02.REPACK.1080p.WEB.x264-GRP", episodeFile: "Cool.Show.S01E02.1080p.WEB.x264-GRP", wantApplied: true, wantChecked: true, wantMessagePart: "a linked episode has a different REPACK"},
		{name: "skip recheck names the repack, not an incomplete pack", episode: "Cool.Show.S01E02.REPACK.1080p.WEB.x264-GRP", skipRecheck: true, wantMessagePart: "a linked episode has a different REPACK"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			fix := newSeasonPackFixture(t)
			store := &stubSeasonPackRunStore{}
			mediaDir := t.TempDir()
			inst := &models.Instance{
				ID: 1, Name: "Instance1", IsActive: true,
				HasLocalFilesystemAccess: true,
				UseHardlinks:             true,
				HardlinkBaseDir:          t.TempDir(),
			}
			names := []string{"Cool.Show.S01E01.1080p.WEB.x264-GRP", tt.episode, "Cool.Show.S01E03.1080p.WEB.x264-GRP", "Cool.Show.S01E04.1080p.WEB.x264-GRP"}
			episodes := make([]qbt.Torrent, len(names))
			for i, name := range names {
				file := name
				if i == 1 {
					file = cmp.Or(tt.episodeFile, name)
				}
				episodes[i] = qbt.Torrent{Hash: "e0" + string(rune('1'+i)), Name: name, ContentPath: filepath.Join(mediaDir, file+".mkv"), Progress: 1}
			}
			writeEpisodeSources(t, episodes)

			sm := newMultiFakeSyncManager(map[int][]qbt.Torrent{inst.ID: episodes}, map[int]*models.Instance{inst.ID: inst})
			sm.files = seasonPackEpisodeFiles(t, fix.torrentData, "e01", "e02", "e03", "e04")
			sm.files["e02"] = qbt.TorrentFiles{{Name: cmp.Or(tt.episodeFile, tt.episode) + ".mkv", Size: sm.files["e02"][0].Size}}
			svc := testService(t, Parts{
				Instances:      &fakeInstanceStore{instances: map[int]*models.Instance{inst.ID: inst}},
				Sync:           &seasonPackSyncManager{fakeSyncManager: sm},
				SeasonPackRuns: store,
			})
			settings := defaultSettings(true, 0.75)
			settings.settings.SkipRecheck = tt.skipRecheck
			settings.settings.SeasonPackSkipRepackCompare = true
			svc.settingsSource = settings
			svc.backendPool = fsops.NewPool(svc.instanceStore, local.NewBackend())
			settler := NewSettler(&settleFake{}, store)
			svc.settler = settler
			adds := withLinkAdder(svc)

			resp, err := svc.ApplySeasonPackWebhook(t.Context(), &SeasonPackApplyRequest{TorrentName: fix.packName, TorrentData: fix.torrentData})
			require.NoError(t, err)
			require.Equal(t, tt.wantApplied, resp.Applied, resp.Reason)
			require.Len(t, store.runs, 1)
			require.Contains(t, store.runs[0].Message, tt.wantMessagePart)
			if !tt.wantApplied {
				require.Equal(t, "skipped_recheck_fix_tag", store.runs[0].Reason)
				require.Equal(t, "skipped", store.runs[0].Status)
				require.Equal(t, runresult.SkippedRecheckFixTag, seasonPackRefusedStatus(resp.Reason))
				require.NotContains(t, store.runs[0].Message, "incomplete")
				require.Empty(t, adds.added)
				return
			}

			require.Len(t, adds.added, 1)
			_, skipChecking := adds.added[0]["skip_checking"]
			require.Equal(t, !tt.wantChecked, skipChecking)
			require.Equal(t, tt.wantChecked, adds.added[0]["stopped"] == "true")
			if tt.wantChecked {
				var queued *pendingResume
				select {
				case queued = <-settler.queue:
				default:
				}
				require.NotNil(t, queued)
				require.Equal(t, GateThreshold, queued.gate)
				require.True(t, queued.verificationRequired)
			}
		})
	}
}
