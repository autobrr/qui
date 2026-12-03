// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"cmp"
	"slices"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func storedOrder(rules ...*models.Automation) runOrder {
	return orderRun(slices.SortedFunc(slices.Values(rules), func(a, b *models.Automation) int {
		return cmp.Or(cmp.Compare(a.SortOrder, b.SortOrder), cmp.Compare(a.ID, b.ID))
	}))
}

func TestAnInstanceMoveRuleThatBlocksForACrossSeedHoldsTheTorrentAgainstAGlobalMove(t *testing.T) {
	torrents := []qbt.Torrent{
		{Hash: "a", Name: "source", SavePath: "/data/downloads", ContentPath: "/data/downloads/contents", Ratio: 2.5},
		{Hash: "b", Name: "cross-seed", SavePath: "/data/downloads", ContentPath: "/data/downloads/contents", Ratio: 2.0},
	}
	global := &models.Automation{ID: 1, Owner: models.GlobalRuleOwner(), Enabled: true, TrackerPattern: "*",
		Conditions: &models.ActionConditions{SchemaVersion: "1", Move: &models.MoveAction{Enabled: true, Path: "/data/global"}}}
	instanceRule := &models.Automation{ID: 2, Owner: models.InstanceRuleOwner(1), Enabled: true, TrackerPattern: "*",
		Conditions: &models.ActionConditions{SchemaVersion: "1", Move: &models.MoveAction{Enabled: true, Path: "/data/archive", BlockIfCrossSeed: true,
			Condition: &models.RuleCondition{Field: models.FieldRatio, Operator: models.OperatorGreaterThan, Value: "2.0"}}}}

	evalCtx := &EvalContext{SameInstanceContentByHash: sharingByContentPath(torrents)}
	rules := orderRun([]*models.Automation{instanceRule, global}).lastWins
	states := processTorrents(torrentRefs(torrents), rules, evalCtx, buildCrossSeedGroups(torrentRefs(torrents), evalCtx), noSkipWindow(rules...), nil, nil)

	require.NotNil(t, states["a"])
	require.True(t, states["a"].moveHeld, "the instance rule matches the torrent and holds it")
	require.False(t, states["a"].shouldMove, "the instance rule matches the torrent, so the Global move does not run")
	require.True(t, states["b"].shouldMove, "the instance rule does not match the cross-seed, so the Global move runs on it")
	require.Equal(t, "/data/global", states["b"].movePath)
}

func TestAnInstancePauseOrResumeRuleBeatsAGlobalOne(t *testing.T) {
	running := qbt.Torrent{Hash: "a", Name: "running", State: qbt.TorrentStateUploading}
	stopped := qbt.Torrent{Hash: "b", Name: "stopped", State: qbt.TorrentStateStoppedUp}
	torrents := []qbt.Torrent{running, stopped}
	rule := func(id int, owner models.RuleOwner, conditions *models.ActionConditions) *models.Automation {
		conditions.SchemaVersion = "1"
		return &models.Automation{ID: id, Owner: owner, Enabled: true, TrackerPattern: "*", Conditions: conditions}
	}
	pause := &models.ActionConditions{Pause: &models.PauseAction{Enabled: true}}
	resume := &models.ActionConditions{Resume: &models.ResumeAction{Enabled: true}}

	for _, tc := range []struct {
		name            string
		rules           []*models.Automation
		pauses, resumes []string
	}{
		{"Global pause, instance resume", []*models.Automation{rule(1, models.GlobalRuleOwner(), pause), rule(2, models.InstanceRuleOwner(1), resume)}, nil, []string{stopped.Hash}},
		{"Global resume, instance pause", []*models.Automation{rule(1, models.GlobalRuleOwner(), resume), rule(2, models.InstanceRuleOwner(1), pause)}, []string{running.Hash}, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rules := orderRun(tc.rules).lastWins
			states := processTorrents(torrentRefs(torrents), rules, &EvalContext{}, nil, noSkipWindow(rules...), nil, nil)
			var pauses, resumes []string
			for hash, state := range states {
				if state.shouldPause {
					pauses = append(pauses, hash)
				}
				if state.shouldResume {
					resumes = append(resumes, hash)
				}
			}
			require.Equal(t, tc.pauses, pauses)
			require.Equal(t, tc.resumes, resumes)
		})
	}
}

func TestOrderRunKeepsAListWithoutGlobalRules(t *testing.T) {
	rules := []*models.Automation{
		{ID: 3, SortOrder: 2, Owner: models.InstanceRuleOwner(1)},
		{ID: 1, SortOrder: 1, Owner: models.InstanceRuleOwner(1)},
		{ID: 2, SortOrder: 1, Owner: models.InstanceRuleOwner(1)},
	}
	order := orderRun(rules)
	require.Equal(t, rules, order.lastWins)
	require.Equal(t, rules, order.firstWins)
	require.Equal(t, map[int]int{3: 0, 1: 1, 2: 2}, order.pos)
}

func TestTheCrossSeedTagStepReadsTheCombinedOrder(t *testing.T) {
	removeRule := tagExpansionRule(&models.TagAction{Enabled: true, Tags: []string{"managed"}, Mode: models.TagModeRemove, IncludeCrossSeeds: true})
	removeRule.ID, removeRule.Name, removeRule.SortOrder = 1, "Instance remove", 1
	removeRule.Owner = models.InstanceRuleOwner(1)
	addRule := tagExpansionRule(&models.TagAction{Enabled: true, Tags: []string{"managed"}, Mode: models.TagModeAdd, IncludeCrossSeeds: true})
	addRule.ID, addRule.Name, addRule.SortOrder = 2, "Global add", 9
	addRule.Owner = models.GlobalRuleOwner()
	removeRef := ruleRef{id: removeRule.ID, name: removeRule.Name}
	addRef := ruleRef{id: addRule.ID, name: addRule.Name}

	for _, order := range [][]*models.Automation{{removeRule, addRule}, {addRule, removeRule}} {
		torrents := []qbt.Torrent{
			{Hash: "a-trigger", SavePath: "/data", ContentPath: "/data/show"},
			{Hash: "z-trigger", SavePath: "/data", ContentPath: "/data/show", Tags: "managed"},
			{Hash: "m-sibling", SavePath: "/data", ContentPath: "/data/show", Tags: "managed"},
		}
		states := map[string]*torrentDesiredState{
			"a-trigger": {hash: "a-trigger", currentTags: map[string]struct{}{}, tagActions: map[string]string{"managed": "add"},
				tagRuleByTag: map[string]ruleRef{"managed": addRef}, tagExpandByTag: map[string]tagExpandIntent{"managed": {rule: addRef, action: "add"}}},
			"z-trigger": {hash: "z-trigger", currentTags: parseTorrentTags("managed"), tagActions: map[string]string{"managed": "remove"},
				tagRuleByTag: map[string]ruleRef{"managed": removeRef}, tagExpandByTag: map[string]tagExpandIntent{"managed": {rule: removeRef, action: "remove"}}},
		}

		expandTagStatesForCrossSeeds(states, orderRun(order), crossSeedGroupsForTest(torrents))

		require.Equal(t, "remove", states["m-sibling"].tagActions["managed"], "the instance rule runs after the Global rule, whatever their stored positions")
		require.Equal(t, removeRef, states["m-sibling"].tagRuleByTag["managed"])
	}
}

func TestAnInstanceTagRuleForTheCrossSeedsBeatsAGlobalTagRuleOnASibling(t *testing.T) {
	for _, tc := range []struct {
		name          string
		addOwner      models.RuleOwner
		siblingAction string
	}{
		{"instance add beats Global remove", models.InstanceRuleOwner(1), ""},
		{"Global add does not beat Global remove", models.GlobalRuleOwner(), "remove"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			globalRemove := tagExpansionRule(&models.TagAction{Enabled: true, Tags: []string{"managed"}, Mode: models.TagModeRemove})
			globalRemove.ID, globalRemove.Name, globalRemove.Owner = 1, "Global remove", models.GlobalRuleOwner()
			add := tagExpansionRule(&models.TagAction{Enabled: true, Tags: []string{"managed"}, Mode: models.TagModeAdd, IncludeCrossSeeds: true})
			add.ID, add.Name, add.Owner = 2, "Add", tc.addOwner
			removeRef := ruleRef{id: globalRemove.ID, name: globalRemove.Name}
			addRef := ruleRef{id: add.ID, name: add.Name}

			torrents := []qbt.Torrent{
				{Hash: "a-trigger", SavePath: "/data", ContentPath: "/data/show"},
				{Hash: "m-sibling", SavePath: "/data", ContentPath: "/data/show", Tags: "managed"},
			}
			states := map[string]*torrentDesiredState{
				"a-trigger": {hash: "a-trigger", currentTags: map[string]struct{}{}, tagActions: map[string]string{"managed": "add"},
					tagRuleByTag: map[string]ruleRef{"managed": addRef}, tagExpandByTag: map[string]tagExpandIntent{"managed": {rule: addRef, action: "add"}}},
				"m-sibling": {hash: "m-sibling", currentTags: parseTorrentTags("managed"), tagActions: map[string]string{"managed": "remove"},
					tagRuleByTag: map[string]ruleRef{"managed": removeRef}},
			}

			expandTagStatesForCrossSeeds(states, orderRun([]*models.Automation{globalRemove, add}), crossSeedGroupsForTest(torrents))

			require.Equal(t, tc.siblingAction, states["m-sibling"].tagActions["managed"])
		})
	}
}

func TestTheLaterInstanceCategoryRuleDecidesACrossSeedThatAGlobalRuleChose(t *testing.T) {
	category := func(id, sortOrder int, owner models.RuleOwner) *models.Automation {
		return &models.Automation{ID: id, SortOrder: sortOrder, Owner: owner, Enabled: true, TrackerPattern: "*", Conditions: &models.ActionConditions{SchemaVersion: "1"}}
	}
	rules := storedOrder(category(1, 1, models.GlobalRuleOwner()), category(2, 1, models.InstanceRuleOwner(1)), category(3, 2, models.InstanceRuleOwner(1)))
	torrents := []qbt.Torrent{
		{Hash: "a", SavePath: "/data", ContentPath: "/data/show"},
		{Hash: "b", SavePath: "/data", ContentPath: "/data/show"},
		{Hash: "c", SavePath: "/data", ContentPath: "/data/show"},
	}
	crossSeeds := crossSeedGroupsForTest(torrents)
	decide := func(name string, ruleID int, includeCrossSeeds bool) *torrentDesiredState {
		return &torrentDesiredState{category: &name, categoryRuleID: ruleID, categoryRule: ruleRef{id: ruleID}, categoryIncludeCrossSeeds: includeCrossSeeds}
	}

	for range 50 {
		states := map[string]*torrentDesiredState{
			"a": decide("archive", 2, true),
			"b": decide("default", 1, false),
			"c": decide("other", 3, true),
		}
		applyInstanceCategoryToCrossSeeds(runPlanInput{states: states, rules: rules, crossSeeds: crossSeeds,
			deletions: &deletionSelection{byHash: map[string]selectedDeletion{}, triggers: map[string]struct{}{}}})

		require.Equal(t, "other", *states["b"].category, "the instance rule that runs last decides, as for a torrent that both rules match")
		require.Equal(t, 3, states["b"].categoryRuleID)
		require.Equal(t, "archive", *states["a"].category, "an instance rule's own choice stays")
		require.Equal(t, "other", *states["c"].category)
	}
}
