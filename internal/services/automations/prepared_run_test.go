// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func testPreparedRun(rules []*models.Automation, parts runParts) *preparedRun {
	parts.order = orderRun(rules)
	if parts.facts == nil {
		parts.facts = &EvalContext{}
	}
	return assembleRun(&parts)
}

func TestPreparedRun_OneActionUsesTheEditedRulesLedger(t *testing.T) {
	torrent := &qbt.Torrent{Hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}
	condition := &models.RuleCondition{Field: FieldFreeSpace, Operator: OperatorLessThan, Value: "100"}
	rule := planTestRule(7, &models.ActionConditions{
		Category: &models.CategoryAction{Enabled: true, Category: "archive", Condition: condition},
		Pause:    &models.PauseAction{Enabled: true},
	})
	other := planTestRule(8, rule.Conditions)
	run := testPreparedRun([]*models.Automation{rule, other}, runParts{
		torrents: []*qbt.Torrent{torrent},
		ledgers:  map[int]*freeSpaceLedger{7: testFreeSpaceLedger(50, 0), 8: testFreeSpaceLedger(150, 0)},
	})

	entered := run.enter(other)
	require.False(t, EvaluateConditionWithContext(condition, *torrent, entered.facts, 0))
	only := oneAction(rule, models.ActionConditions{Category: rule.Conditions.Category})
	entered = run.enter(only)
	require.True(t, EvaluateConditionWithContext(entered.rule.Conditions.Category.Condition, *torrent, entered.facts, 0))
	require.Nil(t, entered.rule.Conditions.Pause)
	require.NotNil(t, rule.Conditions.Pause)
}

func TestPreparedRun_OneActionUsesItsRulesGroupsAndTrackers(t *testing.T) {
	first := scopeTestTorrent(magnetHash, true, "a.test", "b.test")
	second := scopeTestTorrent(withMetaHash, true, "a.test")
	condition := &models.RuleCondition{Field: FieldGroupSize, GroupID: "peers", Operator: OperatorEqual, Value: "2"}
	grouped := func(id int, key string) *models.Automation {
		return planTestRule(id, &models.ActionConditions{
			Grouping: &models.GroupingConfig{Groups: []models.GroupDefinition{{ID: "peers", Keys: []string{key}}}},
			Category: &models.CategoryAction{Enabled: true, Category: "archive", Condition: condition},
		})
	}
	byTracker := grouped(1, groupKeyTrackerDomain)
	byTracker.TrackerPattern = "b.test"
	byIdentity := grouped(2, groupKeyHardlinkSignature)
	run := testPreparedRun([]*models.Automation{byTracker, byIdentity}, runParts{
		torrents: []*qbt.Torrent{&first, &second},
		trackers: trackerLookupOf(first, second),
		facts:    &EvalContext{HardlinkSignatureByHash: map[string]string{first.Hash: "one", second.Hash: "two"}},
	})

	require.Equal(t, scopeIn, run.scope.answer(byTracker, &first))
	require.Equal(t, scopeOtherTracker, run.scope.answer(byTracker, &second))
	entered := run.enter(byIdentity)
	require.False(t, EvaluateConditionWithContext(condition, first, entered.facts, 0))
	entered = run.enter(oneAction(byTracker, models.ActionConditions{Category: byTracker.Conditions.Category}))
	require.True(t, EvaluateConditionWithContext(condition, first, entered.facts, 0))
}

func TestPreparedRun_CategoryPreviewIncludesTorrentsSharingFiles(t *testing.T) {
	trigger := &qbt.Torrent{Hash: withMetaHash, Tags: "archive"}
	member := &qbt.Torrent{Hash: magnetHash}
	rule := parityCategoryRule(models.CategoryAction{IncludeCrossSeeds: true})
	rule.ID = 7
	run := testPreparedRun([]*models.Automation{rule}, runParts{
		torrents: []*qbt.Torrent{trigger, member},
		facts:    &EvalContext{SameInstanceContentByHash: sharedFiles([2]string{trigger.Hash, member.Hash})},
		planRule: oneAction(rule, models.ActionConditions{Category: rule.Conditions.Category}),
	})

	plan, direct := (&Service{}).planPreview(t.Context(), 1, run)
	require.ElementsMatch(t, []string{trigger.Hash, member.Hash}, plan.category.byTarget["archive"])
	require.Contains(t, direct, trigger.Hash)
	require.NotContains(t, direct, member.Hash)
}

func TestOpenLiveRun_MissingInstanceFailsOnlyWhenThereIsWork(t *testing.T) {
	svc, _, _ := newStubService(t, nil)
	const missingInstance = 1
	rules := []*models.Automation{planTestRule(7, &models.ActionConditions{Pause: &models.PauseAction{Enabled: true}})}
	torrents := []*qbt.Torrent{{Hash: withMetaHash}}
	options := runOptions{kind: liveRun, now: svc.now()}

	empty, err := svc.openRun(t.Context(), missingInstance, nil, rules, options)
	require.NoError(t, err)
	require.True(t, empty.nothingToDo)

	_, err = svc.openRun(t.Context(), missingInstance, torrents, rules, options)
	require.ErrorIs(t, err, models.ErrInstanceNotFound)
}

func TestOpenRun_DryRunAndLiveSkipsHaveSeparateOutcomes(t *testing.T) {
	svc, instanceID, _ := newSkipTestService(t, webAPIQbit46)
	rule := parityDeleteRule(DeleteModeKeepFiles, privateIs("false", false))
	rule.ID = 1
	rules := []*models.Automation{rule}
	torrents := []*qbt.Torrent{{Hash: withMetaHash}}

	dry, err := svc.openRun(t.Context(), instanceID, torrents, rules, runOptions{kind: dryRun, now: svc.now()})
	require.NoError(t, err)
	requireSkipEntry(t, dry.activities, models.ActivityOutcomeDryRun, string(models.FieldPrivate), "qBittorrent 5.0+")

	live, err := svc.openRun(t.Context(), instanceID, torrents, rules, runOptions{kind: liveRun, now: svc.now()})
	require.NoError(t, err)
	requireSkipEntry(t, live.activities, models.ActivityOutcomeSkipped, string(models.FieldPrivate), "qBittorrent 5.0+")
}
