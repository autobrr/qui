// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"fmt"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
)

func bench50kTorrentRefs() []*qbt.Torrent {
	torrents := benchEvalTorrents(50000)
	refs := make([]*qbt.Torrent, len(torrents))
	for i := range torrents {
		torrents[i].SavePath = "/data/downloads"
		torrents[i].ContentPath = "/data/downloads/" + torrents[i].Name
		refs[i] = &torrents[i]
	}
	return refs
}

func BenchmarkBuildEvalContext50k(b *testing.B) {
	torrents := bench50kTorrentRefs()
	svc := &Service{}
	instance := &models.Instance{ID: 1, SelectionKey: "main"}
	rules := []*models.Automation{{
		ID:             1,
		Name:           "plain-rule",
		Enabled:        true,
		TrackerPattern: "*",
		Conditions: &models.ActionConditions{
			Pause: &models.PauseAction{
				Enabled:   true,
				Condition: benchRule(),
			},
		},
	}}
	needs := NeedsFor(rules)
	ctx := b.Context()

	b.ReportAllocs()
	for b.Loop() {
		evalCtx, _, err := svc.buildEvalContext(ctx, instance.ID, instance, torrents, needs, nil)
		if err != nil {
			b.Fatal(err)
		}
		if evalCtx == nil {
			b.Fatal("expected eval context")
		}
	}
}

func BenchmarkCheckMove50k(b *testing.B) {
	torrents := bench50kTorrentRefs()
	unmatchedCond := &models.RuleCondition{Field: FieldCategory, Operator: models.OperatorEqual, Value: "never-matches"}
	matchedCond := &models.RuleCondition{Field: FieldRatio, Operator: models.OperatorGreaterThanOrEqual, Value: "0"}
	state := &torrentDesiredState{}

	cases := []struct {
		name   string
		action *models.MoveAction
	}{
		{
			name:   "static_unmatched",
			action: &models.MoveAction{Enabled: true, Path: "/data/archive", Condition: unmatchedCond},
		},
		{
			name:   "static_matched",
			action: &models.MoveAction{Enabled: true, Path: "/data/archive", Condition: matchedCond},
		},
		{
			name:   "templated_unmatched",
			action: &models.MoveAction{Enabled: true, Path: "/data/archive/{{.Category}}", Condition: unmatchedCond},
		},
		{
			name:   "templated_matched",
			action: &models.MoveAction{Enabled: true, Path: "/data/archive/{{.Category}}", Condition: matchedCond},
		},
	}

	for _, tc := range cases {
		b.Run(tc.name, func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				evalCtx := &EvalContext{}
				ready := 0
				for _, t := range torrents {
					_, chk := checkMove(tc.action, *t, state, evalCtx)
					if chk == moveReady {
						ready++
					}
				}
				if tc.action.Condition == matchedCond && ready == 0 {
					b.Fatal("expected moves")
				}
			}
		})
	}
}

func BenchmarkContainsInCategory(b *testing.B) {
	torrents := make([]*qbt.Torrent, 2000)
	for i := range torrents {
		cat := "tv"
		if i%2 == 0 {
			cat = "imported-tv"
		}
		torrents[i] = &qbt.Torrent{
			Hash:     fmt.Sprintf("%040x", i),
			Name:     fmt.Sprintf("Example.Series.Title.%02d.S01E%02d.1080p.WEB-DL-GRP", i%40, i%20+1),
			Category: cat,
		}
	}
	cond := &RuleCondition{
		Field:    FieldName,
		Operator: OperatorContainsIn,
		Value:    "imported-tv",
	}
	svc := &Service{}
	needs := NeedsFor([]*models.Automation{{
		ID:      1,
		Enabled: true,
		Conditions: &models.ActionConditions{
			Pause: &models.PauseAction{Enabled: true, Condition: cond},
		},
	}})
	evalCtx, _, err := svc.buildEvalContext(b.Context(), 1, nil, torrents, needs, nil)
	if err != nil {
		b.Fatal(err)
	}

	b.ReportAllocs()
	for b.Loop() {
		matches := 0
		for _, t := range torrents {
			if EvaluateConditionWithContext(cond, *t, evalCtx, 0) {
				matches++
			}
		}
		if matches == 0 {
			b.Fatal("expected matches")
		}
	}
}

func BenchmarkRunSessionAddGroups50k(b *testing.B) {
	torrents := bench50kTorrentRefs()
	byHash := make(map[string]torrentSlot, len(torrents))
	for i, t := range torrents {
		byHash[t.Hash] = torrentSlot{torrent: t, position: i}
	}
	links := map[string][]string{
		torrents[0].Hash: {torrents[1].Hash},
		torrents[1].Hash: {torrents[0].Hash},
	}
	starts := []string{torrents[0].Hash}

	b.ReportAllocs()
	for b.Loop() {
		r := &runSession{
			byHash: byHash,
			links:  links,
			groups: &crossSeedGroups{byHash: make(map[string][]*qbt.Torrent)},
		}
		added := r.addGroups(starts)
		if len(added) != 2 {
			b.Fatalf("expected 2 added, got %d", len(added))
		}
	}
}

func BenchmarkCategoryGroupsAddMembers50k(b *testing.B) {
	torrents := bench50kTorrentRefs()
	torrentByHash := make(map[string]*qbt.Torrent, len(torrents))
	for _, t := range torrents {
		torrentByHash[t.Hash] = t
	}
	k := groupExpandKey{ruleID: 1, groupID: "g"}
	memberHashes := []string{torrents[0].Hash, torrents[1].Hash, torrents[2].Hash}
	idx := &groupIndex{
		groupID: "g",
		keyByHash: map[string]string{
			torrents[0].Hash: "key-1",
			torrents[1].Hash: "key-1",
			torrents[2].Hash: "key-1",
		},
		hashesByKey: map[string][]string{
			"key-1": memberHashes,
		},
	}
	groups := &categoryGroups{
		indexes: map[groupExpandKey]*groupIndex{k: idx},
		expand:  map[groupExpandKey]map[string]struct{}{k: {"key-1": {}}},
		rules:   map[groupExpandKey]ruleRef{k: {id: 1, name: "cat-group"}},
	}
	in := runPlanInput{
		torrents:      torrents,
		torrentByHash: torrentByHash,
		deletions:     &deletionSelection{},
		states:        map[string]*torrentDesiredState{},
	}

	b.ReportAllocs()
	for b.Loop() {
		ruleByHash := map[string]ruleRef{torrents[0].Hash: {id: 1, name: "cat-group"}}
		expanded := groups.addMembers(in, "archive", []string{torrents[0].Hash}, ruleByHash)
		if len(expanded) != 3 {
			b.Fatalf("expected 3 expanded, got %d", len(expanded))
		}
	}
}
