// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"encoding/base64"
	"fmt"
	"strings"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/packoutcome"
	"github.com/autobrr/qui/internal/services/jackett"
)

const usablePackName = "Harbor.Lights.S02.1080p.WEB.H264-LUMA"

type usableEpisodeCase struct {
	name         string
	pack         string
	held         qbt.Torrent
	excludeTag   string
	wantDiverted bool
}

func usableEpisodeCases() []usableEpisodeCase {
	return []usableEpisodeCase{
		{
			name:         "an episode of the same release is usable",
			held:         qbt.Torrent{Name: "Harbor.Lights.S02E03.1080p.WEB.H264-LUMA"},
			wantDiverted: true,
		},
		{
			name: "an episode of another group is not usable",
			held: qbt.Torrent{Name: "Harbor.Lights.S02E03.1080p.WEB.H264-KESTREL"},
		},
		{
			name: "an episode in another resolution is not usable",
			held: qbt.Torrent{Name: "Harbor.Lights.S02E03.720p.WEB.H264-LUMA"},
		},
		{
			name: "an episode from another source is not usable",
			held: qbt.Torrent{Name: "Harbor.Lights.S02E03.1080p.BluRay.H264-LUMA"},
		},
		{
			name:         "a WEB-DL episode is usable for a WEBRip pack of the same group",
			pack:         "Harbor.Lights.S02.1080p.AMZN.WEBRip.DDP5.1.H.264-LUMA",
			held:         qbt.Torrent{Name: "Harbor.Lights.S02E03.1080p.AMZN.WEB-DL.DDP5.1.H.264-LUMA"},
			wantDiverted: true,
		},
		{
			name:         "a WEBRip episode is usable for a WEB-DL pack of the same group",
			pack:         "Harbor.Lights.S02.1080p.AMZN.WEB-DL.DDP5.1.H.264-LUMA",
			held:         qbt.Torrent{Name: "Harbor.Lights.S02E03.1080p.AMZN.WEBRip.DDP5.1.H.264-LUMA"},
			wantDiverted: true,
		},
		{
			name: "a WEB-DL episode of another group is not usable for a WEBRip pack",
			pack: "Harbor.Lights.S02.1080p.AMZN.WEBRip.DDP5.1.H.264-LUMA",
			held: qbt.Torrent{Name: "Harbor.Lights.S02E03.1080p.AMZN.WEB-DL.DDP5.1.H.264-KESTREL"},
		},
		{
			name:       "an episode that the webhook source filters exclude is not usable",
			held:       qbt.Torrent{Name: "Harbor.Lights.S02E03.1080p.WEB.H264-LUMA", Tags: "keep-out"},
			excludeTag: "keep-out",
		},
	}
}

type usableEpisodeRig struct {
	svc      *Service
	packName string
	add      *seasonPackAddStandIn
	settings *models.CrossSeedAutomationSettings
	instance *models.Instance
	held     qbt.Torrent
	pack     []byte
}

func newUsableEpisodeRig(t *testing.T, tc usableEpisodeCase, torznab *jackett.Service) *usableEpisodeRig {
	t.Helper()
	instance := &models.Instance{ID: 1, Name: "main", IsActive: true}
	held := tc.held
	held.Hash = fakeHash("held")
	held.Progress = 1
	held.Size = 1 << 30
	settings := models.DefaultCrossSeedAutomationSettings()
	settings.SeasonPackAutomationEnabled = true
	settings.TargetInstanceIDs = []int{instance.ID}
	if tc.excludeTag != "" {
		settings.WebhookSourceExcludeTags = []string{tc.excludeTag}
	}
	add := newSeasonPackAddStandIn(func(context.Context, seasonPackRequest) (*seasonPackApplyResult, error) {
		return &seasonPackApplyResult{outcome: packoutcome.TooFewUsableEpisodes, instanceID: instance.ID}, nil
	})
	svc := testService(t, Parts{
		Instances: &fakeInstanceStore{instances: map[int]*models.Instance{instance.ID: instance}},
		Sync: newFakeSyncManager(instance, []qbt.Torrent{held}, map[string]qbt.TorrentFiles{
			held.Hash: {{Name: held.Name + ".mkv", Size: held.Size}},
		}),
		Torznab:  torznab,
		Settings: fixedSettings{settings: settings},
	})
	realInjection(svc).seasonPackAdd = add
	packName := cmp.Or(tc.pack, usablePackName)
	return &usableEpisodeRig{
		svc:      svc,
		packName: packName,
		add:      add,
		settings: settings,
		instance: instance,
		held:     held,
		pack: createTestTorrent(t, packName, []string{
			strings.Replace(packName, ".S02.", ".S02E01.", 1) + ".mkv",
			strings.Replace(packName, ".S02.", ".S02E02.", 1) + ".mkv",
			strings.Replace(packName, ".S02.", ".S02E03.", 1) + ".mkv",
		}, 16384),
	}
}

func (r *usableEpisodeRig) requireDiverted(t *testing.T, want bool) {
	t.Helper()
	if want {
		require.Len(t, r.add.Requests(), 1, "the season pack add must run")
		require.Equal(t, r.packName, r.add.Requests()[0].name)
		return
	}
	require.Empty(t, r.add.Requests(), "a pack with no usable episodes must not reach the season pack add")
}

func TestRSS_DivertsASeasonPackOnlyWithAUsableEpisode(t *testing.T) {
	t.Parallel()
	for _, tc := range usableEpisodeCases() {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			torznab := newTorznabServer(t, 10)
			rig := newUsableEpisodeRig(t, tc, torznab.jackett)
			run := &rssRun{CrossSeedRun: &models.CrossSeedRun{}}

			_, _, err := rig.svc.processAutomationCandidate(t.Context(), run, rig.settings, nil, jackett.SearchResult{
				Indexer:     "Example",
				IndexerID:   10,
				Title:       rig.packName,
				DownloadURL: torznab.serve("pack.torrent", rig.pack),
				GUID:        "guid-pack",
				Size:        3 << 30,
			}, AutomationRunOptions{}, map[int]jackett.EnabledIndexerInfo{})
			require.NoError(t, err)

			rig.requireDiverted(t, tc.wantDiverted)
			if !tc.wantDiverted {
				require.Empty(t, torznab.downloads(), "a pack that cannot divert is not downloaded")
				require.NotEmpty(t, run.Results)
				require.Equal(t, "no_match", run.Results[len(run.Results)-1].Reason.String())
			}
		})
	}
}

func TestLibraryScanSource_DivertsASeasonPackOnlyWithAUsableEpisode(t *testing.T) {
	t.Parallel()
	for _, tc := range usableEpisodeCases() {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			torznab := newTorznabServer(t, 10)
			rig := newUsableEpisodeRig(t, tc, torznab.jackett)

			match := TorrentSearchResult{
				Indexer:     "Example",
				IndexerID:   10,
				Title:       rig.packName,
				DownloadURL: torznab.serve("pack.torrent", rig.pack),
				SearchDecision: searchDecisionProvenance{Class: searchCandidateClassStrict}.
					bindSource(rig.instance.ID, mustParseHash(t, rig.held.Hash)),
			}
			_, err := rig.svc.executeCrossSeedSearchAttempt(t.Context(), rig.instance.ID, defaultsFor(triggerSeededSearch, rig.settings), &rig.held, match, time.Now())
			require.NoError(t, err)

			rig.requireDiverted(t, tc.wantDiverted)
		})
	}
}

func TestWebhookWithoutTorrentName_DivertsASeasonPackOnlyWithAUsableEpisode(t *testing.T) {
	t.Parallel()
	for _, tc := range usableEpisodeCases() {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			rig := newUsableEpisodeRig(t, tc, nil)

			_, err := rig.svc.AutobrrApply(t.Context(), &AutobrrApplyRequest{
				TorrentData: base64.StdEncoding.EncodeToString(rig.pack),
				InstanceIDs: []int{rig.instance.ID},
			})
			require.NoError(t, err)

			rig.requireDiverted(t, tc.wantDiverted)
		})
	}
}

func TestRSS_ACountForOnePackDoesNotAnswerForAnotherCodec(t *testing.T) {
	t.Parallel()
	torznab := newTorznabServer(t, 10)
	rig := newUsableEpisodeRig(t, usableEpisodeCase{held: qbt.Torrent{Name: "Harbor.Lights.S02E03.1080p.WEB.H264-LUMA"}}, torznab.jackett)
	autoCtx := &automationContext{candidateCache: make(map[string]*FindCandidatesResponse)}
	run := &rssRun{CrossSeedRun: &models.CrossSeedRun{}}

	for i, name := range []string{"Harbor.Lights.S02.1080p.WEB.H265-LUMA", usablePackName} {
		_, _, err := rig.svc.processAutomationCandidate(t.Context(), run, rig.settings, autoCtx, jackett.SearchResult{
			Indexer:     "Example",
			IndexerID:   10,
			Title:       name,
			DownloadURL: torznab.serve(fmt.Sprintf("pack-%d.torrent", i), rig.pack),
			GUID:        fmt.Sprintf("guid-pack-%d", i),
			Size:        3 << 30,
		}, AutomationRunOptions{}, map[int]jackett.EnabledIndexerInfo{})
		require.NoError(t, err)
	}

	rig.requireDiverted(t, true)
}
