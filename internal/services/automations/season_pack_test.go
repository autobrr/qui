// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"
	"errors"
	"fmt"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/testutil/logbudget"
	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/pkg/releases"
)

func newSeasonPackInstanceStore(t *testing.T, active []bool) *models.InstanceStore {
	t.Helper()
	store, err := models.NewInstanceStore(testdb.NewMigratedSQLite(t, "season-pack"), make([]byte, 32))
	require.NoError(t, err)
	for i, isActive := range active {
		inst, err := store.Create(t.Context(), fmt.Sprintf("inst-%d", i+1), "http://127.0.0.1:1", "", "", nil, nil, false, nil)
		require.NoError(t, err)
		if !isActive {
			_, err = store.SetActiveState(t.Context(), inst.ID, false)
			require.NoError(t, err)
		}
	}
	return store
}

func testSeasonPacks(t *testing.T, parser *releases.Parser, torrents []*qbt.Torrent) seasonPackSet {
	t.Helper()
	packs := make(seasonPackSet)
	svc := &Service{releaseParser: parser}
	svc.readSeasonPacks(t.Context(), 1, torrents, packs, nil)
	return packs
}

func requireSeasonPackStatus(t *testing.T, parser *releases.Parser, packs seasonPackSet, name, want string) {
	t.Helper()
	got, known := packs.status(parser.Parse(name))
	require.True(t, known)
	require.Equal(t, want, got)
}

func TestSeasonPackStatus(t *testing.T) {
	parser := releases.NewDefaultParser()
	packs := testSeasonPacks(t, parser, torrentRefs([]qbt.Torrent{
		{Name: "Show.Name.S01.1080p.WEB-DL.DDP5.1.H.264-GRP"},
		{Name: "Show.Name.S01.Extended.Cut.1080p.WEB-DL.DDP5.1.H.264-GRP"},
		{Name: "Other.Show.S01-S03.1080p.WEB-DL.DDP5.1.H.264-GRP"},
		{Name: "Special.Show.S00.1080p.WEB-DL.DDP5.1.H.264-GRP"},
		{Name: "Show.Name.Complete.Series.1080p.WEB-DL.DDP5.1.H.264-GRP"},
		{Name: "Show.Name.S01E05E06.1080p.WEB-DL.DDP5.1.H.264-GRP"},
	}))

	tests := []struct {
		name string
		want string
	}{
		{"Show.Name.S01.1080p.WEB-DL.DDP5.1.H.264-GRP", SeasonPackStatusPack},
		{"Show.Name.S01E03.1080p.WEB-DL.DDP5.1.H.264-GRP", SeasonPackStatusPacked},
		{"Show.Name.S01E03.The.Long.Night.1080p.WEB-DL.DDP5.1.H.264-GRP", SeasonPackStatusPacked},
		{"Show.Name.S01E03.with.Audio.Description.1080p.WEB-DL.DDP5.1.H.264-GRP", SeasonPackStatusUnpacked},
		{"Show.Name.S01E03.REPACK.1080p.WEB-DL.DDP5.1.H.264-GRP", SeasonPackStatusUnpacked},
		{"Show.Name.S01E03.720p.WEB-DL.DDP5.1.H.264-GRP", SeasonPackStatusUnpacked},
		{"Show.Name.S01E03.1080p.WEB-DL.DDP5.1.H.264-OTHER", SeasonPackStatusUnpacked},
		{"Show.Name.S01E03.1080p.BluRay.DDP5.1.H.264-GRP", SeasonPackStatusUnpacked},
		{"Show.Name.S01E03.Extended.Cut.1080p.WEB-DL.DDP5.1.H.264-GRP", SeasonPackStatusPacked},
		{"Show.Name.S02E01.1080p.WEB-DL.DDP5.1.H.264-GRP", SeasonPackStatusUnpacked},
		{"Other.Show.S01-S03.1080p.WEB-DL.DDP5.1.H.264-GRP", ""},
		{"Other.Show.S02E04.1080p.WEB-DL.DDP5.1.H.264-GRP", SeasonPackStatusUnpacked},
		{"Show.Name.S01E05E06.1080p.WEB-DL.DDP5.1.H.264-GRP", SeasonPackStatusPacked},
		{"Show.Name.S02E05E06.1080p.WEB-DL.DDP5.1.H.264-GRP", SeasonPackStatusUnpacked},
		{"Special.Show.S00E02.1080p.WEB-DL.DDP5.1.H.264-GRP", SeasonPackStatusPacked},
		{"Show.Name.Complete.Series.1080p.WEB-DL.DDP5.1.H.264-GRP", ""},
		{"Some.Movie.2021.1080p.BluRay.x264-GRP", ""},
		{"Daily.Show.2024.01.05.1080p.WEB.h264-GRP", ""},
		{"[SubGroup] Anime Show - 01 [1080p][HEVC]", ""},
		{"", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			requireSeasonPackStatus(t, parser, packs, tt.name, tt.want)
		})
	}
}

func TestSeasonPackStatus_EditionPackDoesNotCoverPlainEpisode(t *testing.T) {
	parser := releases.NewDefaultParser()
	packs := testSeasonPacks(t, parser, torrentRefs([]qbt.Torrent{{Name: "Show.Name.S01.Extended.Cut.1080p.WEB-DL.DDP5.1.H.264-GRP"}}))
	requireSeasonPackStatus(t, parser, packs, "Show.Name.S01E03.1080p.WEB-DL.DDP5.1.H.264-GRP", SeasonPackStatusUnpacked)
	requireSeasonPackStatus(t, parser, packs, "Show.Name.S01E03.Extended.Cut.1080p.WEB-DL.DDP5.1.H.264-GRP", SeasonPackStatusPacked)
}

func TestSeasonPackStatus_EpisodeRangeWithoutPack(t *testing.T) {
	parser := releases.NewDefaultParser()
	packs := testSeasonPacks(t, parser, torrentRefs([]qbt.Torrent{{Name: "Show.Name.S01E05E06.1080p.WEB-DL.DDP5.1.H.264-GRP"}}))
	require.Empty(t, packs, "an episode range is not a pack")
	requireSeasonPackStatus(t, parser, packs, "Show.Name.S01E05E06.1080p.WEB-DL.DDP5.1.H.264-GRP", SeasonPackStatusUnpacked)
}

type seasonPackViewsReader struct {
	staticFilesReader
	fileReads  map[int][]string
	stale      string
	byInstance map[int][]qbittorrent.CrossInstanceTorrentView
	failing    map[int]bool
	read       []int
}

func (r *seasonPackViewsReader) GetTorrentFilesBatch(ctx context.Context, instanceID int, hashes []string, read qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error) {
	r.fileReads[instanceID] = append(r.fileReads[instanceID], hashes...)
	files, err := r.staticFilesReader.GetTorrentFilesBatch(ctx, instanceID, hashes, read)
	if read.OnStale != nil && r.stale != "" {
		read.OnStale(instanceID, r.stale)
	}
	if len(files) != len(hashes) {
		return files, errors.New("one file list unavailable")
	}
	return files, err
}

func (*seasonPackViewsReader) GetTorrentRefs(context.Context, int, qbittorrent.TorrentRefFilter) ([]*qbt.Torrent, error) {
	return nil, nil
}

func (r *seasonPackViewsReader) GetCachedInstanceTorrents(_ context.Context, instanceID int) ([]qbittorrent.CrossInstanceTorrentView, error) {
	r.read = append(r.read, instanceID)
	if r.failing[instanceID] {
		return nil, errors.New("instance unreachable")
	}
	return r.byInstance[instanceID], nil
}

func seasonPackView(name string) qbittorrent.CrossInstanceTorrentView {
	return qbittorrent.CrossInstanceTorrentView{TorrentView: &qbittorrent.TorrentView{Torrent: &qbt.Torrent{Name: name}}}
}

func TestSeasonPackStatusReadsOtherActiveInstances(t *testing.T) {
	reader := &seasonPackViewsReader{byInstance: map[int][]qbittorrent.CrossInstanceTorrentView{
		1: {seasonPackView("Show.Name.S01E03.1080p.WEB-DL.DDP5.1.H.264-GRP")},
		2: {seasonPackView("Show.Name.S01.1080p.WEB-DL.DDP5.1.H.264-GRP")},
		3: {seasonPackView("Show.Name.S02.1080p.WEB-DL.DDP5.1.H.264-GRP")},
	}}
	s := &Service{
		instanceStore: newSeasonPackInstanceStore(t, []bool{true, true, false}),
		filesReader:   reader,
		releaseParser: releases.NewDefaultParser(),
	}

	torrents := torrentRefs([]qbt.Torrent{
		{Hash: sessionA, Name: "Show.Name.S01E03.1080p.WEB-DL.DDP5.1.H.264-GRP"},
		{Hash: sessionB, Name: "Show.Name.S02E03.1080p.WEB-DL.DDP5.1.H.264-GRP"},
	})
	_, packs := s.buildSeasonPackStatuses(t.Context(), 1, torrents, RuleNeeds{SeasonPackAnyInstance: true})
	require.Equal(t, []int{2}, reader.read, "reuses the current instance and skips the inactive one")
	packed, known := packs.lookup(sessionA)
	require.True(t, known)
	require.Equal(t, SeasonPackStatusPacked, packed)
	unpacked, known := packs.lookup(sessionB)
	require.True(t, known)
	require.Equal(t, SeasonPackStatusUnpacked, unpacked)
}

func TestSeasonPackStatusSkipsUnreadableInstance(t *testing.T) {
	reader := &seasonPackViewsReader{
		byInstance: map[int][]qbittorrent.CrossInstanceTorrentView{2: {seasonPackView("Show.Name.S01.1080p.WEB-DL.DDP5.1.H.264-GRP")}},
		failing:    map[int]bool{1: true},
	}
	s := &Service{
		instanceStore: newSeasonPackInstanceStore(t, []bool{true, true, true}),
		filesReader:   reader,
		releaseParser: releases.NewDefaultParser(),
	}

	torrents := []*qbt.Torrent{{Hash: sessionA, Name: "Show.Name.S01E03.1080p.WEB-DL.DDP5.1.H.264-GRP"}}
	_, packs := s.buildSeasonPackStatuses(t.Context(), 3, torrents, RuleNeeds{SeasonPackAnyInstance: true})
	require.Equal(t, []int{1, 2}, reader.read)
	status, known := packs.lookup(sessionA)
	require.True(t, known)
	require.Equal(t, SeasonPackStatusPacked, status)
}

func TestSeasonPackStatus_PreviewScoreRuleGate(t *testing.T) {
	rule := &models.Automation{SortingConfig: &models.SortingConfig{
		Type: models.SortingTypeScore,
		ScoreRules: []models.ScoreRule{{
			Type: models.ScoreRuleTypeConditional,
			Conditional: &models.ConditionalScoreRule{
				Score:     1,
				Condition: &RuleCondition{Field: FieldSeasonPackStatus, Operator: OperatorEqual, Value: SeasonPackStatusPacked},
			},
		}},
	}}
	s := &Service{releaseParser: releases.NewDefaultParser()}
	evalCtx, _, err := s.buildEvalContext(t.Context(), 1, nil, torrentRefs([]qbt.Torrent{{Hash: sessionA, Name: "Show.Name.S01.1080p.WEB-DL.DDP5.1.H.264-GRP"}}), previewNeeds(rule), nil)
	require.NoError(t, err)
	status, known := evalCtx.seasonPacks.lookup(sessionA)
	require.True(t, known)
	require.Equal(t, SeasonPackStatusPack, status)
}

func TestSeasonPackStatusChecksAmbiguousNamesBeforeActing(t *testing.T) {
	const movie = "Copper.Season.2.2008.1080p.AMZN.WEB-DL.DDP5.1.H.264-MOCK.mkv"
	const season = "Copper.Season.3.2010.1080p.AMZN.WEB-DL.DDP5.1.H.264-MOCK"
	rule := deleteRule(DeleteModeKeepFiles, &RuleCondition{Field: FieldSeasonPackStatus, Operator: OperatorEqual, Value: SeasonPackStatusPack})
	runEachFormOn(t, func(t *testing.T) (*Service, int, *stubQbt, *recordingMatcher) {
		svc, id, stub, matcher := newRecordingStubServiceOf(t, []stubTorrent{
			{sessionA, movie, "", ""},
			{sessionB, season, "", ""},
			{sessionC, "Meadow.S01.1080p.WEB-DL-MOCK", "", ""},
		}, false)
		svc.filesReader = staticFilesReader{
			sessionA: {{Name: movie}, {Name: "Extras/Copper.S02E01.mkv"}, {Name: "Copper.S02E02.srt"}},
			sessionB: {{Name: "Copper.S03E01.mkv"}, {Name: "Copper.S03E02.mkv"}},
		}
		return svc, id, stub, matcher
	}, rule, deleteOutcome{deleted: []string{sessionB, sessionC}}, func(t *testing.T, _ []ResolveRequest, stub *stubQbt) {
		require.NotContains(t, stub.writtenHashes()["delete"], sessionA)
	})
}

func TestSeasonPackStatusUsesOnlyConfirmedEpisodes(t *testing.T) {
	const suffix = ".1080p.WEB-DL-MOCK"
	const ambiguous = "Copper.Season.2.2008" + suffix
	files := &countingFilesReader{staticFilesReader: staticFilesReader{
		sessionA: {{Name: "Copper.S02E01.mkv"}, {Name: "Copper.S02E02.mkv"}, {Name: "Samples/Copper.S02E03.mkv"}},
		sessionB: {{Name: ambiguous + ".mkv"}},
	}}
	svc := &Service{releaseParser: releases.NewDefaultParser(), filesReader: files}
	t.Cleanup(svc.releaseParser.Close)
	torrents := []qbt.Torrent{
		{Hash: sessionA, Name: ambiguous},
		{Hash: sessionB, Name: ambiguous},
		{Hash: sessionC, Name: "Copper.S02E01E02" + suffix},
		{Hash: "dddddddddddddddddddddddddddddddddddddddd", Name: "Copper.S02E02E03" + suffix},
		{Hash: "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", Name: "Copper.S02E03" + suffix},
		{Hash: "ffffffffffffffffffffffffffffffffffffffff", Name: "Copper.S02E01.720p.WEB-DL-MOCK"},
	}
	ctx, _, err := svc.buildEvalContext(t.Context(), 1, nil, torrentRefs(torrents), RuleNeeds{SeasonPack: true}, nil)
	require.NoError(t, err)
	for i, want := range []string{"pack", "", "packed", "unpacked", "unpacked", "unpacked"} {
		match, known := evaluateCondition(&RuleCondition{Field: FieldSeasonPackStatus, Operator: OperatorEqual, Value: want}, torrents[i], ctx, 0)
		require.True(t, known && match, "%s %s want %q", torrents[i].Hash, torrents[i].Name, want)
	}
	require.ElementsMatch(t, []string{sessionA, sessionB}, files.asked)
}

func TestSeasonPackStatusDoesNotTranslateAbsoluteNumbers(t *testing.T) {
	parser := releases.NewDefaultParser()
	t.Cleanup(parser.Close)
	files := staticFilesReader{sessionA: {{Name: "Copper.E01.mkv"}, {Name: "Copper.E02.mkv"}}}
	svc := &Service{releaseParser: parser, filesReader: files}
	torrents := []*qbt.Torrent{
		{Hash: sessionA, Name: "Copper.Season.1.2008.1080p.WEB-DL-MOCK"},
		{Hash: sessionB, Name: "Copper.S01E01.1080p.WEB-DL-MOCK"},
		{Hash: sessionC, Name: "Copper.S01E03.1080p.WEB-DL-MOCK"},
	}
	statuses, _ := svc.buildSeasonPackStatuses(t.Context(), 1, torrents, RuleNeeds{SeasonPack: true})
	status, known := statuses.lookup(sessionA)
	require.True(t, known)
	require.Equal(t, SeasonPackStatusPack, status)
	require.True(t, statuses.unknown(sessionB))
	require.True(t, statuses.unknown(sessionC))
}

func TestSeasonPackStatusMissingFilesStayUnknown(t *testing.T) {
	torrents := []qbt.Torrent{
		{Hash: sessionA, Name: "Copper Season 2 (2008) 1080p WEB-DL-MOCK"},
		{Hash: sessionB, Name: "Copper.S02E01.1080p.WEB-DL-MOCK"},
		{Hash: sessionC, Name: "Copper.S03E01.1080p.WEB-DL-MOCK"},
	}
	svc := &Service{releaseParser: releases.NewDefaultParser(), filesReader: staticFilesReader{}}
	t.Cleanup(svc.releaseParser.Close)
	ctx, _, err := svc.buildEvalContext(t.Context(), 1, nil, torrentRefs(torrents), RuleNeeds{SeasonPack: true}, nil)
	require.NoError(t, err)
	for _, cond := range []*RuleCondition{
		{Field: FieldSeasonPackStatus, Operator: OperatorEqual, Value: "packed"},
		{Field: FieldSeasonPackStatus, Operator: OperatorNotEqual, Value: "unpacked"},
		{Operator: OperatorAnd, Negate: true, Conditions: []*RuleCondition{{Field: FieldSeasonPackStatus, Operator: OperatorEqual, Value: "unpacked"}}},
	} {
		for _, torrent := range torrents[:2] {
			match, known := evaluateCondition(cond, torrent, ctx, 0)
			require.False(t, known)
			require.False(t, match)
		}
	}
	require.True(t, EvaluateConditionWithContext(&RuleCondition{Field: FieldSeasonPackStatus, Operator: OperatorEqual, Value: "unpacked"}, torrents[2], ctx, 0))
}

func TestSeasonPackStatusFullSyncPreservesTagWhileWaitingForFiles(t *testing.T) {
	const name = "Copper.Season.2.2008.1080p.WEB-DL-MOCK"
	svc, id, stub := newWriteStubService(t, []stubTorrent{
		{sessionA, name, "season", ""},
		{sessionB, name, "season", ""},
		{sessionC, "Meadow.S01.1080p.WEB-DL-MOCK", "", ""},
	})
	svc.filesReader = staticFilesReader{sessionB: {{Name: name + ".mkv"}}}
	rule := &models.Automation{
		ID: 1, Name: "tag", TrackerPattern: "*", Enabled: true,
		Conditions: &models.ActionConditions{Tag: &models.TagAction{
			Enabled: true, Mode: models.TagModeFull, Tags: []string{"season"},
			Condition: &RuleCondition{Field: FieldSeasonPackStatus, Operator: OperatorEqual, Value: SeasonPackStatusPack},
		}},
	}
	_, err := svc.applyRulesForInstance(t.Context(), id, true, []*models.Automation{rule}, false)
	require.NoError(t, err)
	require.ElementsMatch(t, []string{sessionB, sessionC}, stub.writtenHashes()["tag"])
}

func TestSeasonPackStatusCountsAPackReservedForTransfer(t *testing.T) {
	svc, id, stub := newWriteStubService(t, []stubTorrent{
		{sessionA, "Birch.S01.1080p.WEB-DL-MOCK", "", ""},
		{sessionB, "Birch.S01E01.1080p.WEB-DL-MOCK", "", ""},
		{sessionC, "Birch.S02E01.1080p.WEB-DL-MOCK", "", ""},
	})
	svc.SetClaimedTorrents(fakeTransfers{claimed: sessionA})
	rule := deleteRule(DeleteModeKeepFiles, &RuleCondition{Field: FieldSeasonPackStatusAnyInstance, Operator: OperatorEqual, Value: SeasonPackStatusUnpacked})
	preview, err := svc.PreviewDeleteRule(t.Context(), id, rule, 10, 0, "")
	require.NoError(t, err)
	require.Len(t, preview.Examples, 1)
	require.Equal(t, sessionC, preview.Examples[0].Hash)

	_, err = svc.applyRulesForInstance(t.Context(), id, true, []*models.Automation{rule}, false)
	require.NoError(t, err)
	require.Equal(t, []string{sessionC}, stub.writtenHashes()["delete"])
}

func TestSeasonPackStatusAnyInstanceUsesPartialFileResults(t *testing.T) {
	const suffix = ".1080p.WEB-DL-MOCK"
	const renaming = "1111111111111111111111111111111111111111"
	remote := []qbittorrent.CrossInstanceTorrentView{
		seasonPackView("Copper.Season.2.2008" + suffix),
		seasonPackView("Birch.Season.1.2012" + suffix),
		seasonPackView("Maple.Season.3.2010" + suffix),
		seasonPackView("Elm.Season.2.2014" + suffix),
	}
	remote[0].Hash = sessionA
	remote[1].Hash = sessionB
	remote[2].Hash = sessionC
	remote[3].Hash = renaming
	reader := &seasonPackViewsReader{
		byInstance: map[int][]qbittorrent.CrossInstanceTorrentView{2: remote},
		fileReads:  make(map[int][]string),
		stale:      renaming,
		staticFilesReader: staticFilesReader{
			sessionA: {{Name: remote[0].Name + ".mkv"}},
			sessionB: {{Name: "Birch.S01E01.mkv"}, {Name: "Birch.S01E02.mkv"}},
			renaming: {{Name: "Elm.S02E01.mkv"}, {Name: "Elm.S02E02.mkv"}},
		},
	}
	svc := &Service{instanceStore: newSeasonPackInstanceStore(t, []bool{true, true}), filesReader: reader, releaseParser: releases.NewDefaultParser()}
	t.Cleanup(svc.releaseParser.Close)
	local := torrentRefs([]qbt.Torrent{
		{Hash: "dddddddddddddddddddddddddddddddddddddddd", Name: "Copper.S02E01" + suffix},
		{Hash: "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", Name: "Birch.S01E01" + suffix},
		{Hash: "ffffffffffffffffffffffffffffffffffffffff", Name: "Maple.S03E01" + suffix},
		{Hash: "2222222222222222222222222222222222222222", Name: "Elm.S02E03" + suffix},
	})
	var same, anyInstance seasonStatuses
	lines := logbudget.Count(t, func() {
		same, anyInstance = svc.buildSeasonPackStatuses(t.Context(), 1, local, RuleNeeds{SeasonPack: true, SeasonPackAnyInstance: true})
	})
	require.Equal(t, 1, lines.Message("automations: some season pack file lists are unavailable"))
	for i, want := range []string{SeasonPackStatusUnpacked, SeasonPackStatusPacked, "", ""} {
		localStatus, known := same.lookup(local[i].Hash)
		require.True(t, known)
		require.Equal(t, SeasonPackStatusUnpacked, localStatus)
		status, known := anyInstance.lookup(local[i].Hash)
		require.Equal(t, want != "", known)
		require.Equal(t, want, status)
	}
	require.Equal(t, map[int][]string{2: {sessionA, sessionB, sessionC, renaming}}, reader.fileReads)
}
