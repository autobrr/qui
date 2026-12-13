// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"encoding/base64"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/jackett"
)

func TestASeasonPackApplyThatDriftsStartsACooldownForRSS(t *testing.T) {
	pack := packOf(t, packShow, packShowEpisode, 1, 2, 3, 4)
	held := packTorrents('1', packShowEpisode, 1, 2, 3, 4)[:2]
	for _, tt := range []struct {
		name  string
		apply func(t *testing.T, svc *packApplyService)
	}{
		{name: "the season pack apply endpoint", apply: func(t *testing.T, svc *packApplyService) {
			require.Equal(t, "drifted", svc.apply(t, packShow, pack).Reason)
		}},
		{name: "autobrr apply with a torrent name", apply: func(t *testing.T, svc *packApplyService) {
			_, err := svc.AutobrrApply(t.Context(), &AutobrrApplyRequest{TorrentName: packShow, TorrentData: pack, InstanceIDs: []int{1}})
			require.NoError(t, err)
		}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			root := t.TempDir()
			rig := newPackRig(t, root, packLibraryOnDisk(t, root, append(packTorrents('2', packNotHeldFile, 1), held...)))
			rig.settings.SeasonPackAutomationEnabled = true
			rig.settings.TargetInstanceIDs = []int{1}
			svc := rig.applying(rig.held())
			store, err := models.NewCrossSeedStore(rig.db, make([]byte, 32))
			require.NoError(t, err)
			svc.automationStore = store
			torznab := newTorznabServer(t, 10)
			svc.jackettService = torznab.jackett

			tt.apply(t, svc)
			runs := svc.takeRuns()
			require.Len(t, runs, 1)
			require.Equal(t, "drifted", runs[0].Reason)

			data, err := base64.StdEncoding.DecodeString(pack)
			require.NoError(t, err)
			run := &rssRun{CrossSeedRun: &models.CrossSeedRun{}}
			settings := rig.settings
			status, _, err := svc.processAutomationCandidate(t.Context(), run, &settings, nil, jackett.SearchResult{
				Indexer: "Example", IndexerID: 10, Title: packShow, GUID: "rss-pack",
				DownloadURL: torznab.serve("rss-pack.torrent", data), Size: 4 * packLocalFileSize,
			}, AutomationRunOptions{}, map[int]jackett.EnabledIndexerInfo{})
			require.NoError(t, err)

			require.Equal(t, models.CrossSeedFeedItemStatusSkipped, status)
			require.NotEmpty(t, run.Results)
			require.Equal(t, runresult.SeasonPackCooldown.Code(), run.Results[len(run.Results)-1].Reason.Code())
			require.Empty(t, svc.takeRuns(), "a pack that waits out its cooldown writes no Season pack run")

			tt.apply(t, svc)
			require.Len(t, svc.takeRuns(), 1, "the apply goes ahead during the cooldown")
		})
	}
}

func TestASeasonPackApplyHoldsATorrentForGoodOnlyWhenItsOwnNameReadsNoEpisode(t *testing.T) {
	for _, tt := range []struct {
		name        string
		submitted   string
		pack        func(t *testing.T) string
		wantForGood bool
	}{
		{name: "a name of another season", submitted: "Amber.Quay.S02.1080p.WEB.x264-GRP9", pack: func(t *testing.T) string {
			return packOf(t, packShow, packShowEpisode, 1, 2, 3, 4)
		}},
		{name: "a torrent with no episode files", submitted: packShow, pack: func(t *testing.T) string {
			return base64.StdEncoding.EncodeToString(createTestTorrent(t, packShow, []string{packShow + ".nfo", "Sample/sample.mkv"}, 16384))
		}, wantForGood: true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			root := t.TempDir()
			rig := newPackRig(t, root, packLibraryOnDisk(t, root, packTorrents('1', packShowEpisode, 1, 2)))
			rig.settings.SeasonPackAutomationEnabled = true
			rig.settings.TargetInstanceIDs = []int{1}
			svc := rig.applying(rig.held())
			store, err := models.NewCrossSeedStore(rig.db, make([]byte, 32))
			require.NoError(t, err)
			svc.automationStore = store
			pack := tt.pack(t)

			require.Equal(t, seasonPackNoEpisodeFiles, svc.apply(t, tt.submitted, pack).Message)

			data, err := base64.StdEncoding.DecodeString(pack)
			require.NoError(t, err)
			cooldown, found, err := store.GetSeasonPackCooldown(t.Context(), models.SeasonPackCooldownTorrent, torrentHashOf(t, data))
			require.NoError(t, err)
			require.Equal(t, tt.wantForGood, found && cooldown.HeldForGood)
		})
	}
}
