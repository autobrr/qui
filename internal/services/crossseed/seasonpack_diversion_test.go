// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/go-torrent/bencode"
	"github.com/autobrr/go-torrent/metainfo"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/packoutcome"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/testutil/logbudget"
	"github.com/autobrr/qui/pkg/infohash"
)

func buildSeasonPackTorrentB64(t *testing.T, name string, episodeFiles []string) string {
	t.Helper()

	files := make([]metainfo.FileInfo, 0, len(episodeFiles))
	for _, f := range episodeFiles {
		files = append(files, metainfo.FileInfo{Path: []string{f}, Length: 1 << 30})
	}
	info := metainfo.Info{
		Name:        name,
		PieceLength: 262144,
		Files:       files,
	}
	infoBytes, err := bencode.Marshal(info)
	require.NoError(t, err)

	mi := metainfo.MetaInfo{InfoBytes: infoBytes}
	var buf bytes.Buffer
	require.NoError(t, mi.Write(&buf))
	return base64.StdEncoding.EncodeToString(buf.Bytes())
}

func TestCrossSeed_DivertsSeasonPackToAssembly(t *testing.T) {
	t.Parallel()

	packName := "Show.Title.S01.1080p.WEB.H264-GRP"
	packB64 := buildSeasonPackTorrentB64(t, packName, []string{
		"Show.Title.S01E01.1080p.WEB.H264-GRP.mkv",
		"Show.Title.S01E02.1080p.WEB.H264-GRP.mkv",
		"Show.Title.S01E03.1080p.WEB.H264-GRP.mkv",
	})

	episodeTorrents := []qbt.Torrent{
		{Hash: "ep1", Name: "Show.Title.S01E01.1080p.WEB.H264-GRP", Progress: 1.0},
	}
	episodeFiles := map[string]qbt.TorrentFiles{
		"ep1": {{Name: "Show.Title.S01E01.1080p.WEB.H264-GRP.mkv", Size: 1 << 30}},
	}

	tests := []struct {
		name              string
		automationEnabled bool
		libraryTorrents   []qbt.Torrent
		libraryFiles      map[string]qbt.TorrentFiles
		decisionClass     searchCandidateClass
		relaxed           matchDifferences
		applied           bool
		wantDiverted      bool
		wantSuccess       bool
	}{
		{
			name:              "diverts when episode candidates exist and toggle on",
			automationEnabled: true,
			libraryTorrents:   episodeTorrents,
			libraryFiles:      episodeFiles,
			applied:           true,
			wantDiverted:      true,
			wantSuccess:       true,
		},
		{
			name:              "no diversion when toggle off",
			automationEnabled: false,
			libraryTorrents:   episodeTorrents,
			libraryFiles:      episodeFiles,
			wantDiverted:      false,
			wantSuccess:       false,
		},
		{
			name:              "no diversion when library has no related episodes",
			automationEnabled: true,
			libraryTorrents: []qbt.Torrent{
				{Hash: "other", Name: "Other.Show.S05E09.1080p.WEB.H264-GRP", Progress: 1.0},
			},
			libraryFiles: map[string]qbt.TorrentFiles{
				"other": {{Name: "Other.Show.S05E09.1080p.WEB.H264-GRP.mkv", Size: 1 << 30}},
			},
			wantDiverted: false,
			wantSuccess:  false,
		},
		{
			name:              "diversion attempt below threshold stays unsuccessful",
			automationEnabled: true,
			libraryTorrents:   episodeTorrents,
			libraryFiles:      episodeFiles,
			applied:           false,
			wantDiverted:      true,
			wantSuccess:       false,
		},
		{
			name:              "verification-required search match never diverts",
			automationEnabled: true,
			libraryTorrents:   episodeTorrents,
			libraryFiles:      episodeFiles,
			decisionClass:     searchCandidateClassExactSizeFallback,
			relaxed:           differencesOf(differenceGroup),
			applied:           true,
			wantDiverted:      false,
			wantSuccess:       false,
		},
		{
			name:              "title rescue never diverts",
			automationEnabled: true,
			libraryTorrents:   episodeTorrents,
			libraryFiles:      episodeFiles,
			decisionClass:     searchCandidateClassTitleRescue,
			applied:           true,
			wantDiverted:      false,
			wantSuccess:       false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			instance := &models.Instance{ID: 1, Name: "main"}
			settings := models.DefaultCrossSeedAutomationSettings()
			settings.SeasonPackAutomationEnabled = tt.automationEnabled

			seasonPackAdd := newSeasonPackAddStandIn(func(context.Context, seasonPackRequest) (*seasonPackApplyResult, error) {
				if !tt.applied {
					return &seasonPackApplyResult{outcome: packoutcome.TooFewUsableEpisodes}, nil
				}
				return &seasonPackApplyResult{
					outcome:    packoutcome.Applied,
					instanceID: instance.ID,
					matched:    1,
					total:      3,
					coverage:   1.0 / 3.0,
				}, nil
			})
			svc := testService(t, Parts{
				Instances: &fakeInstanceStore{instances: map[int]*models.Instance{1: instance}},
				Sync:      newFakeSyncManager(instance, tt.libraryTorrents, tt.libraryFiles),
				Settings:  fixedSettings{settings: settings},
			})
			realInjection(svc).seasonPackAdd = seasonPackAdd

			resp, err := svc.CrossSeed(context.Background(), &CrossSeedRequest{
				TorrentData:            packB64,
				TargetInstanceIDs:      []int{instance.ID},
				FindIndividualEpisodes: true,
				IndexerName:            "tracker",
				SearchDecision: searchDecisionProvenance{
					Class:   tt.decisionClass,
					Relaxed: tt.relaxed,
				},
			})
			require.NoError(t, err)

			requests := seasonPackAdd.Requests()
			if !tt.wantDiverted {
				require.Empty(t, requests, "season pack apply should not have been invoked")
			} else {
				require.Len(t, requests, 1, "season pack apply should have been invoked")
				diverted := requests[0]
				require.Equal(t, packName, diverted.name)
				require.Equal(t, packB64, diverted.torrentData)
				require.Equal(t, []int{instance.ID}, diverted.instanceIDs)
				require.Equal(t, "tracker", diverted.indexer)
				require.True(t, diverted.autonomous, "diverted request must use the autonomous gate")
			}

			require.Equal(t, tt.wantSuccess, resp.Success)
			if tt.wantDiverted && tt.applied {
				require.Len(t, resp.Results, 1)
				require.Equal(t, runresult.Added, resp.Results[0].Status)
				require.Equal(t, instance.ID, resp.Results[0].InstanceID)
			}
		})
	}
}

func TestSelectedHashDoesNotDivertAFailedAddToAssembly(t *testing.T) {
	instance := &models.Instance{ID: 1, Name: "main", IsActive: true}
	chosen := qbt.Torrent{Hash: fakeHash(cooldownEpisode), Name: cooldownEpisode, Progress: 1, Size: 1 << 20, SavePath: t.TempDir()}
	held := newFakeSyncManager(instance, []qbt.Torrent{chosen}, map[string]qbt.TorrentFiles{
		chosen.Hash: {{Name: chosen.Name + ".mkv", Size: chosen.Size}},
	})
	client := &adderFake{serviceSync: &applyFakeSyncManager{held}, addErr: errors.New("client refused the selected add")}
	settings := models.DefaultCrossSeedAutomationSettings()
	settings.SeasonPackAutomationEnabled = true
	settings.FindIndividualEpisodes = true
	svc := testService(t, Parts{
		Instances: &fakeInstanceStore{instances: map[int]*models.Instance{instance.ID: instance}},
		Sync:      client,
		Settings:  fixedSettings{settings: settings},
	})
	packs := newSeasonPackAddStandIn(func(context.Context, seasonPackRequest) (*seasonPackApplyResult, error) {
		return &seasonPackApplyResult{instanceID: instance.ID, outcome: packoutcome.Applied, matched: 1, total: 10}, nil
	})
	realInjection(svc).seasonPackAdd = packs

	pack := cooldownPackTorrent(t, cooldownPack, cooldownPiece)
	req := CrossSeedRequest{
		TorrentData:       base64.StdEncoding.EncodeToString(pack),
		TargetInstanceIDs: []int{instance.ID},
		ManualTargetHash:  chosen.Hash,
	}
	var direct *CrossSeedResponse
	selection := logbudget.CountWhere(t, func(line string) bool {
		return strings.Contains(line, `"manualTargetHash":"`+chosen.Hash+`"`)
	}, func() {
		var err error
		direct, err = svc.CrossSeed(t.Context(), &req)
		require.NoError(t, err)
	})
	require.NotEmpty(t, selection, "a failed manual add identifies the chosen target in the log")
	require.False(t, direct.Success)
	require.Len(t, direct.Results, 1)
	require.Equal(t, runresult.Error, direct.Results[0].Status)
	require.Contains(t, direct.Results[0].Message, client.addErr.Error())
	require.Equal(t, []int{instance.ID}, client.instanceIDs)
	require.Empty(t, packs.Requests())

	req.ManualTargetHash = ""
	logbudget.AssertSilent(t, func() {
		auto, err := svc.CrossSeed(t.Context(), &req)
		require.NoError(t, err)
		require.True(t, auto.Success)
	}, "manualTargetHash")
	require.Len(t, packs.Requests(), 1)
}

func TestMaybeDivertSeasonPack_ResolvesInstanceNameOnAppend(t *testing.T) {
	t.Parallel()

	settings := models.DefaultCrossSeedAutomationSettings()
	settings.SeasonPackAutomationEnabled = true

	seasonPackAdd := newSeasonPackAddStandIn(func(context.Context, seasonPackRequest) (*seasonPackApplyResult, error) {
		return &seasonPackApplyResult{outcome: packoutcome.Applied, instanceID: 1, matched: 2, total: 3}, nil
	})
	svc := testService(t, Parts{
		Instances: &fakeInstanceStore{instances: map[int]*models.Instance{
			1: {ID: 1, Name: "main"},
		}},
		Settings: fixedSettings{settings: settings},
	})
	realInjection(svc).seasonPackAdd = seasonPackAdd

	response := &CrossSeedResponse{
		Results: []InstanceCrossSeedResult{
			{InstanceID: 2, InstanceName: "other", Success: false, Status: runresult.NoMatch},
		},
	}
	realInjection(svc).maybeDivertSeasonPack(context.Background(), &CrossSeedRequest{TorrentData: "cGFjaw==", TargetInstanceIDs: []int{1, 2}, IndexerName: "tracker"}, "Show.Title.S01.1080p.WEB.H264-GRP", infohash.Hash{}, response)

	requests := seasonPackAdd.Requests()
	require.Len(t, requests, 1)
	require.Equal(t, seasonPackRequest{
		name:        "Show.Title.S01.1080p.WEB.H264-GRP",
		torrentData: "cGFjaw==",
		instanceIDs: []int{1, 2},
		indexer:     "tracker",
		autonomous:  true,
	}, requests[0])

	require.True(t, response.Success)
	require.Len(t, response.Results, 2)
	require.Equal(t, 1, response.Results[1].InstanceID)
	require.Equal(t, "main", response.Results[1].InstanceName)
	require.Equal(t, runresult.Added, response.Results[1].Status)
	require.NotNil(t, response.Results[1].MatchedTorrent)
	require.Equal(t, "Show.Title.S01.1080p.WEB.H264-GRP", response.Results[1].MatchedTorrent.Name)
}

func TestMaybeDivertSeasonPack_NamesTheCrossSeedInstance(t *testing.T) {
	t.Parallel()

	settings := models.DefaultCrossSeedAutomationSettings()
	settings.SeasonPackAutomationEnabled = true

	check := new(runhistory.Recheck)
	seasonPackAdd := newSeasonPackAddStandIn(func(context.Context, seasonPackRequest) (*seasonPackApplyResult, error) {
		return &seasonPackApplyResult{outcome: packoutcome.Applied, instanceID: 1, addedInstanceID: 2, matched: 3, total: 3, recheck: check}, nil
	})
	svc := testService(t, Parts{
		Instances: &fakeInstanceStore{instances: map[int]*models.Instance{
			1: {ID: 1, Name: "main"},
			2: {ID: 2, Name: "seedbox"},
		}},
		Settings: fixedSettings{settings: settings},
	})
	realInjection(svc).seasonPackAdd = seasonPackAdd

	response := &CrossSeedResponse{Results: []InstanceCrossSeedResult{{InstanceID: 1, InstanceName: "main", Status: runresult.NoMatch}}}
	realInjection(svc).maybeDivertSeasonPack(context.Background(), &CrossSeedRequest{TorrentData: "cGFjaw==", TargetInstanceIDs: []int{1, 2}, IndexerName: "tracker"}, "Show.Title.S01.1080p.WEB.H264-GRP", infohash.Hash{}, response)

	requests := seasonPackAdd.Requests()
	require.Len(t, requests, 1)
	require.Equal(t, seasonPackRequest{
		name:        "Show.Title.S01.1080p.WEB.H264-GRP",
		torrentData: "cGFjaw==",
		instanceIDs: []int{1, 2},
		indexer:     "tracker",
		autonomous:  true,
	}, requests[0])

	require.Len(t, response.Results, 1)
	result := response.Results[0]
	require.Equal(t, runresult.Added, result.Status)
	require.Equal(t, 1, result.InstanceID)
	require.Equal(t, "main", result.InstanceName)
	require.Equal(t, 2, result.CrossSeedInstanceID)
	require.Equal(t, "seedbox", result.CrossSeedInstanceName)
	require.Same(t, check, result.recheck)
}

func TestProcessAutomationCandidate_DownloadsPackForDiversion(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name              string
		automationEnabled bool
		dryRun            bool
		wantInvoked       bool
		wantDownloads     int
		wantLastReason    string
	}{
		{name: "downloads and invokes CrossSeed when toggle on", automationEnabled: true, wantInvoked: true, wantDownloads: 1},
		{name: "skips without download when toggle off", automationEnabled: false, wantInvoked: false, wantDownloads: 0},
		{
			name:              "dry run reports divertible pack without invoking",
			automationEnabled: true,
			dryRun:            true,
			wantInvoked:       false,
			wantDownloads:     0,
			wantLastReason:    runresult.WouldAdd.Code(),
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			ctx := context.Background()
			rig := newFilesCacheRig(t, stubTorrent(fakeHash("ep1"), "Show.Title.S01E01.1080p.WEB.H264-GRP", qbt.TorrentFiles{{Name: "Show.Title.S01E01.1080p.WEB.H264-GRP.mkv", Size: 1 << 30}}))
			instanceID := rig.instanceID

			torznab := newTorznabServer(t, 10)
			packTorrent := createTestTorrent(t, "Show.Title.S01.1080p.WEB.H264-GRP", []string{"Show.Title.S01E01.1080p.WEB.H264-GRP.mkv"}, 16384)
			packURL := torznab.serve("pack.torrent", packTorrent)
			service := testService(t, Parts{
				Instances: newOrderedInstanceStore(&models.Instance{ID: instanceID, Name: "Test", IsActive: true}),
				Sync:      rig.sm,
				Torznab:   torznab.jackett,
			})
			injection := newInjectionStandIn(func(_ context.Context, _ *CrossSeedRequest) (*CrossSeedResponse, error) {
				return &CrossSeedResponse{Success: false}, nil
			})
			service.injection = injection

			settings := &models.CrossSeedAutomationSettings{
				TargetInstanceIDs:           []int{instanceID},
				FindIndividualEpisodes:      true,
				SeasonPackAutomationEnabled: tt.automationEnabled,
			}

			run := &rssRun{CrossSeedRun: &models.CrossSeedRun{}}
			result := jackett.SearchResult{
				Indexer:     "Example",
				IndexerID:   10,
				Title:       "Show.Title.S01.1080p.WEB.H264-GRP",
				DownloadURL: packURL,
				GUID:        "guid-pack",
				Size:        3 << 30,
			}

			_, _, err := service.processAutomationCandidate(ctx, run, settings, nil, result, AutomationRunOptions{DryRun: tt.dryRun}, map[int]jackett.EnabledIndexerInfo{})
			require.NoError(t, err)
			requests := injection.Requests()
			wantRequests := 0
			if tt.wantInvoked {
				wantRequests = 1
			}
			require.Len(t, requests, wantRequests, "CrossSeed invocation mismatch")
			for _, request := range requests {
				require.Equal(t, base64.StdEncoding.EncodeToString(packTorrent), request.TorrentData, "the Injection gets the downloaded pack")
				require.Equal(t, []int{instanceID}, request.TargetInstanceIDs)
				require.True(t, request.FindIndividualEpisodes)
			}
			require.Len(t, torznab.downloads(), tt.wantDownloads, "torrent download count mismatch")
			if tt.wantLastReason != "" {
				require.NotEmpty(t, run.Results)
				require.Equal(t, tt.wantLastReason, run.Results[len(run.Results)-1].Reason.Code())
			}
		})
	}
}

func TestPrepareSeasonPack_AutonomousGating(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name              string
		autonomous        bool
		webhookEnabled    bool
		automationEnabled bool
		wantRefusal       packoutcome.Outcome
	}{
		{"autonomous requires automation toggle", true, true, false, packoutcome.Disabled},
		{"autonomous admitted by automation toggle", true, false, true, packoutcome.InvalidPayload},
		{"webhook requires webhook toggle", false, false, true, packoutcome.Disabled},
		{"webhook admitted by webhook toggle", false, true, false, packoutcome.InvalidPayload},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			settings := models.DefaultCrossSeedAutomationSettings()
			settings.SeasonPackEnabled = tt.webhookEnabled
			settings.SeasonPackAutomationEnabled = tt.automationEnabled

			svc := testService(t, Parts{Settings: fixedSettings{settings: settings}})

			prep, refusal, _, err := svc.prepareSeasonPackLocally(context.Background(), "", "", nil, tt.autonomous, true)
			require.NoError(t, err)
			require.Nil(t, prep)
			require.Equal(t, tt.wantRefusal, refusal)
		})
	}
}
