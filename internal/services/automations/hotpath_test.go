// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"bytes"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func TestBuildEvalContext_GatesCategoryIndexesOnNeeds(t *testing.T) {
	t.Parallel()

	fixedNow := time.Date(2026, 6, 15, 12, 0, 0, 0, time.UTC)
	svc := &Service{clock: func() time.Time { return fixedNow }}
	torrents := torrentRefs([]qbt.Torrent{
		{Hash: "0000000000000000000000000000000000000001", Name: "Harbor.Watch.S01E01.1080p", Category: "tv"},
		{Hash: "0000000000000000000000000000000000000002", Name: "Harbor.Watch.S01E01.1080p", Category: "imported-tv"},
	})

	plainCtx, _, err := svc.buildEvalContext(t.Context(), 1, nil, torrents, RuleNeeds{}, nil)
	require.NoError(t, err)
	require.Nil(t, plainCtx.CategoryIndex)
	require.Nil(t, plainCtx.CategoryNames)
	require.Nil(t, plainCtx.categoryContainsIndex)
	require.Nil(t, plainCtx.categoryNormByHash)
	require.Equal(t, fixedNow.Unix(), plainCtx.NowUnix)

	existsCtx, _, err := svc.buildEvalContext(t.Context(), 1, nil, torrents, RuleNeeds{CategoryExistsIn: true}, nil)
	require.NoError(t, err)
	require.NotNil(t, existsCtx.CategoryIndex)
	require.Nil(t, existsCtx.categoryContainsIndex)
	require.True(t, EvaluateConditionWithContext(&RuleCondition{
		Field: FieldName, Operator: OperatorExistsIn, Value: "imported-tv",
	}, *torrents[0], existsCtx, 0))

	containsCtx, _, err := svc.buildEvalContext(t.Context(), 1, nil, torrents, RuleNeeds{CategoryContainsIn: true}, nil)
	require.NoError(t, err)
	require.Nil(t, containsCtx.CategoryIndex)
	require.NotNil(t, containsCtx.categoryContainsIndex)
	require.NotNil(t, containsCtx.categoryNormByHash)
	require.True(t, EvaluateConditionWithContext(&RuleCondition{
		Field: FieldName, Operator: OperatorContainsIn, Value: "imported-tv",
	}, *torrents[0], containsCtx, 0))
}

func TestContainsInCategory_IndexedDeduplicationAndSelfExclusion(t *testing.T) {
	t.Parallel()

	const (
		h1 = "1111111111111111111111111111111111111111"
		h2 = "2222222222222222222222222222222222222222"
		h3 = "3333333333333333333333333333333333333333"
		h4 = "4444444444444444444444444444444444444444"
	)

	torrents := torrentRefs([]qbt.Torrent{
		{Hash: h1, Name: "Shared.Release.Title.2025.1080p", Category: "imported"},
		{Hash: h2, Name: "Shared_Release-Title.2025.1080p", Category: "imported"},
		{Hash: h3, Name: "Unique.Release.Title.2025.1080p", Category: "imported"},
		{Hash: h3, Name: "Unique.Release.Title.2025.1080p", Category: "imported"},
		{Hash: h4, Name: "Short", Category: "imported"},
	})

	svc := &Service{}
	evalCtx, _, err := svc.buildEvalContext(t.Context(), 1, nil, torrents, RuleNeeds{CategoryContainsIn: true}, nil)
	require.NoError(t, err)
	require.Len(t, evalCtx.categoryContainsIndex["imported"], 2)

	cond := &RuleCondition{Field: FieldName, Operator: OperatorContainsIn, Value: "imported"}

	require.True(t, EvaluateConditionWithContext(cond, *torrents[0], evalCtx, 0))
	require.True(t, EvaluateConditionWithContext(cond, *torrents[1], evalCtx, 0))
	require.False(t, EvaluateConditionWithContext(cond, *torrents[2], evalCtx, 0))
	require.False(t, EvaluateConditionWithContext(cond, *torrents[4], evalCtx, 0))

	renamed := qbt.Torrent{Hash: h3, Name: "Shared.Release.Title.2025.1080p.REMUX", Category: "tv"}
	require.True(t, EvaluateConditionWithContext(cond, renamed, evalCtx, 0))
}

func TestContainsInCategory_NameAtMinimumLength(t *testing.T) {
	t.Parallel()

	torrents := torrentRefs([]qbt.Torrent{
		{Hash: "abcdef0123456789abcdef0123456789abcdef01", Name: "Harbor.Run", Category: "imported"},
		{Hash: "abcdef0123456789abcdef0123456789abcdef02", Name: "Harbor.Run.2025.1080p", Category: "imported"},
	})
	require.Len(t, normalizeName(torrents[0].Name), minContainsNameLength)

	indexed, _, err := (&Service{}).buildEvalContext(t.Context(), 1, nil, torrents, RuleNeeds{CategoryContainsIn: true}, nil)
	require.NoError(t, err)
	categoryIndex, categoryNames := BuildCategoryIndex(torrents)
	contexts := map[string]*EvalContext{
		"contains index": indexed,
		"category names": {CategoryIndex: categoryIndex, CategoryNames: categoryNames},
	}
	cond := &RuleCondition{Field: FieldName, Operator: OperatorContainsIn, Value: "imported"}

	for name, evalCtx := range contexts {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			for _, torrent := range torrents {
				require.True(t, EvaluateConditionWithContext(cond, *torrent, evalCtx, 0), torrent.Name)
			}
		})
	}
}

func TestCheckMove_ConditionBeforeTemplateAndCaching(t *testing.T) {
	var logs bytes.Buffer
	previous := log.Logger
	log.Logger = zerolog.New(&logs)
	t.Cleanup(func() { log.Logger = previous })

	evalCtx := &EvalContext{}
	torrent := qbt.Torrent{
		Hash:     "abcdef0123456789abcdef0123456789abcdef01",
		Name:     "Harbor.Watch.S01E01.1080p",
		Category: "tv",
		SavePath: "/downloads",
	}

	unmatchedBadTemplate := &models.MoveAction{
		Enabled:   true,
		Path:      "/archive/{{ .Category",
		Condition: &RuleCondition{Field: FieldCategory, Operator: OperatorEqual, Value: "movies"},
	}
	path, chk := checkMove(unmatchedBadTemplate, torrent, nil, evalCtx)
	require.Equal(t, moveConditionNotMet, chk)
	require.Empty(t, path)
	require.Empty(t, logs.String())
	require.Empty(t, evalCtx.pathTemplates)

	staticEmpty := &models.MoveAction{Enabled: true, Path: "   "}
	path, chk = checkMove(staticEmpty, torrent, nil, evalCtx)
	require.Equal(t, moveConditionNotMet, chk)
	require.Empty(t, path)

	staticValid := &models.MoveAction{Enabled: true, Path: " /archive/static "}
	path, chk = checkMove(staticValid, torrent, nil, evalCtx)
	require.Equal(t, moveReady, chk)
	require.Equal(t, "/archive/static", path)
	require.Empty(t, evalCtx.pathTemplates)

	templated := &models.MoveAction{Enabled: true, Path: "/archive/{{.Category}}/{{.IsolationFolderName}}"}
	firstPath, firstChk := checkMove(templated, torrent, nil, evalCtx)
	require.Equal(t, moveReady, firstChk)
	require.Contains(t, firstPath, "/archive/tv/")
	require.Len(t, evalCtx.pathTemplates, 1)

	secondPath, secondChk := checkMove(templated, torrent, nil, evalCtx)
	require.Equal(t, firstChk, secondChk)
	require.Equal(t, firstPath, secondPath)
	require.Len(t, evalCtx.pathTemplates, 1)
}

func TestCategoryGroupsAddMembers_DeterministicAndFiltered(t *testing.T) {
	t.Parallel()

	const (
		h1 = "1111111111111111111111111111111111111111"
		h2 = "2222222222222222222222222222222222222222"
		h3 = "3333333333333333333333333333333333333333"
		h4 = "4444444444444444444444444444444444444444"
		h5 = "5555555555555555555555555555555555555555"
	)
	torrents := torrentRefs([]qbt.Torrent{
		{Hash: h1, Category: "tv"},
		{Hash: h2, Category: "tv"},
		{Hash: h3, Category: "archive"},
		{Hash: h4, Category: "tv"},
		{Hash: h5, Category: "tv"},
	})
	torrentByHash := make(map[string]*qbt.Torrent, len(torrents))
	for _, tr := range torrents {
		torrentByHash[tr.Hash] = tr
	}
	otherCategory := "other"
	k := groupExpandKey{ruleID: 2, groupID: "g"}
	groups := &categoryGroups{
		indexes: map[groupExpandKey]*groupIndex{
			k: {
				groupID:     "g",
				hashesByKey: map[string][]string{"k1": {h1, h2, h3, h4, h5}},
			},
		},
		expand: map[groupExpandKey]map[string]struct{}{k: {"k1": {}}},
		rules:  map[groupExpandKey]ruleRef{k: {id: 2, name: "group-rule"}},
	}
	in := runPlanInput{
		torrents:      torrents,
		torrentByHash: torrentByHash,
		deletions:     &deletionSelection{byHash: map[string]selectedDeletion{h4: {hash: h4}}},
		states:        map[string]*torrentDesiredState{h5: {category: &otherCategory}},
	}
	ruleByHash := map[string]ruleRef{h1: {id: 1, name: "trigger-rule"}}

	got := groups.addMembers(in, "archive", []string{h1}, ruleByHash)
	require.Equal(t, []string{h1, h2}, got)
	require.Equal(t, ruleRef{id: 1, name: "trigger-rule"}, ruleByHash[h1])
	require.Equal(t, ruleRef{id: 2, name: "group-rule"}, ruleByHash[h2])
}

func TestRunSessionAddGroups_SurvivesInPlaceTorrentSort(t *testing.T) {
	t.Parallel()

	torrents := torrentRefs([]qbt.Torrent{
		{Hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", Name: "Alpha"},
		{Hash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", Name: "Beta"},
		{Hash: "cccccccccccccccccccccccccccccccccccccccc", Name: "Gamma"},
	})
	svc := &Service{crossMatcher: sharedFilesMatcher{}}
	evalCtx := &EvalContext{}
	require.NoError(t, svc.openRunSession(t.Context(), 1, torrents, RuleNeeds{CrossMatch: CrossMatchNeeds{SameContent: true}}, evalCtx))

	torrents[0], torrents[2] = torrents[2], torrents[0]

	r := evalCtx.crossSeeds.session
	r.links["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"] = []string{"cccccccccccccccccccccccccccccccccccccccc"}
	r.links["cccccccccccccccccccccccccccccccccccccccc"] = []string{"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}

	added := r.addGroups([]string{"cccccccccccccccccccccccccccccccccccccccc"})
	require.Equal(t, []string{"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "cccccccccccccccccccccccccccccccccccccccc"}, added)
	members := evalCtx.crossSeeds.byHash["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]
	require.Len(t, members, 2)
	require.Equal(t, "Alpha", members[0].Name)
	require.Equal(t, "Gamma", members[1].Name)
}
