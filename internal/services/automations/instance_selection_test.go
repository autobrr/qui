// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/activity"
)

func TestGlobalSelectionBeforeFullTagAndShareLimit(t *testing.T) {
	for _, manual := range []bool{false, true} {
		t.Run(map[bool]string{false: "scheduled", true: "disabled run now"}[manual], func(t *testing.T) {
			stubs := make([]*stubQbt, 0, 3)
			for _, tags := range []string{"match", "match, Seedout", "match, Seedout"} {
				stub, _ := newWriteStub(t, []stubTorrent{{hash: sharedHash, name: "Example", tags: tags, tracker: "http://tracker.example.invalid/announce"}})
				stubs = append(stubs, stub)
			}
			svc, db, ids := newStubService(t, sharedFilesMatcher{}, stubs...)
			svc.cfg.InstanceSelection = true
			rig := &globalRig{t: t, svc: svc, db: db, rules: models.NewAutomationStore(db), instances: ids, stubs: stubs}
			instances, err := svc.instanceStore.List(t.Context())
			require.NoError(t, err)
			condition := &RuleCondition{Operator: OperatorAnd, Conditions: []*RuleCondition{
				tagsContain("match"),
				{Field: models.FieldInstance, Operator: OperatorEqual, Instances: []models.InstanceReference{{Key: instances[0].SelectionKey}, {Key: instances[2].SelectionKey}}},
			}}
			rule := rig.global("Seedout", &models.ActionConditions{
				Tags:        []*models.TagAction{{Enabled: true, Tags: []string{"Seedout"}, Mode: models.TagModeFull, Condition: condition}},
				ShareLimits: &models.ShareLimitsAction{Enabled: true, SeedingTimeMinutes: new(int64(40320)), Condition: condition},
			})
			excluded := instances[2]
			rule.InstanceSelection = models.InstanceSelection{Mode: models.SelectExcept, Instances: []models.InstanceReference{{Key: excluded.SelectionKey}}}
			rule.Enabled = !manual
			rule, err = rig.rules.Update(t.Context(), rule)
			require.NoError(t, err)
			if manual {
				_, risks, err := svc.CheckGlobalRule(t.Context(), rule)
				require.NoError(t, err)
				require.Equal(t, []TagRemovalRisk{{InstanceID: ids[1], InstanceName: instances[1].Name}}, risks)
				runs, err := svc.ApplyGlobalRuleNow(t.Context(), rule)
				require.NoError(t, err)
				require.Len(t, runs, 3)
				require.Equal(t, InstanceExcluded, runs[2].Status)
			} else {
				svc.applyAll(t.Context())
			}
			require.Equal(t, []string{"Seedout"}, rig.written(0, "torrents/addTags", "tags"))
			require.Equal(t, []string{"40320"}, rig.written(0, "torrents/setShareLimits", "seedingTimeLimit"))
			require.Equal(t, []string{"Seedout"}, rig.written(1, "torrents/removeTags", "tags"))
			require.Empty(t, rig.written(1, "torrents/setShareLimits", "seedingTimeLimit"))
			require.Empty(t, stubs[2].recordedWrites())
			require.Empty(t, rig.activity(2))
			tag := rule.Conditions.Tags[0]
			tag.Mode = models.TagModeAdd
			_, risks, err := svc.CheckGlobalRule(t.Context(), rule)
			require.NoError(t, err)
			require.Empty(t, risks)
			tag.Mode = models.TagModeFull
			for range maxConditionDepth {
				tag.Condition = &RuleCondition{Operator: OperatorAnd, Conditions: []*RuleCondition{tag.Condition}}
			}
			_, risks, err = svc.CheckGlobalRule(t.Context(), rule)
			require.NoError(t, err)
			require.Len(t, risks, 2)
		})
	}
}

func TestStoredSelectionSurvivesRestartWithFeatureOff(t *testing.T) {
	rig := newGlobalRig(t)
	instances, err := rig.svc.instanceStore.List(t.Context())
	require.NoError(t, err)
	rule := rig.global("Only first", uploadLimit(100))
	rule.InstanceSelection = models.InstanceSelection{Mode: models.SelectOnly, Instances: []models.InstanceReference{{Key: instances[0].SelectionKey}}}
	_, err = rig.rules.Update(t.Context(), rule)
	require.NoError(t, err)
	stored, err := models.NewAutomationStore(rig.db).Get(t.Context(), models.GlobalRuleOwner(), rule.ID)
	require.NoError(t, err)
	require.ErrorContains(t, rig.svc.ResolveSelection(t.Context(), stored, nil, true), "selection is off")
	rig.tick(0)
	runs, err := rig.svc.ApplyGlobalRuleNow(t.Context(), stored)
	require.NoError(t, err)
	require.Len(t, runs, 2)
	for i, run := range runs {
		require.Equal(t, InstanceExcluded, run.Status)
		require.Empty(t, rig.stubs[i].recordedWrites())
	}
	rig.global("Legacy", uploadLimit(50))
	rig.tick(0)
	require.Equal(t, []string{limitOf(50)}, rig.written(0, "torrents/setUploadLimit", "limit"))
	rig.svc.cfg.InstanceSelection = true
	selected, err := rig.svc.rulesOfInstance(t.Context(), &models.Instance{ID: rig.instances[0]})
	require.NoError(t, err)
	require.Len(t, selected, 2)
	rig.run(1)
	require.Equal(t, []string{limitOf(50)}, rig.written(1, "torrents/setUploadLimit", "limit"))
	_, err = rig.svc.ApplyRuleNow(t.Context(), rig.instances[1], stored)
	require.ErrorIs(t, err, ErrInstanceExcluded)
	_, err = rig.svc.ApplyRuleNow(t.Context(), rig.instances[0], stored)
	require.NoError(t, err)
	require.Equal(t, []string{limitOf(50), limitOf(100)}, rig.written(0, "torrents/setUploadLimit", "limit"))
}

func TestGlobalSelectionPrecedesCompatibilityAndPreview(t *testing.T) {
	rig := newGlobalRig(t)
	rig.svc.cfg.InstanceSelection = true
	instances, err := rig.svc.instanceStore.List(t.Context())
	require.NoError(t, err)
	rule := rig.global("Remove", deleteWhen(DeleteModeKeepFiles, &models.RuleCondition{Field: FieldHardlinkScope, Operator: OperatorEqual, Value: "none"}))
	rule.InstanceSelection = models.InstanceSelection{Mode: models.SelectOnly, Instances: []models.InstanceReference{{Key: instances[0].SelectionKey}, {Key: "gone"}}}
	skips, err := rig.svc.WhereRulesCannotRun(t.Context(), []*models.Automation{rule})
	require.NoError(t, err)
	require.Equal(t, instances[0].Name, rule.InstanceSelection.Instances[0].Name)
	require.True(t, rule.InstanceSelection.Instances[1].Missing)
	require.Len(t, skips[0], 2)
	require.False(t, skips[0][0].Excluded)
	require.NotEmpty(t, skips[0][0].Requires)
	require.True(t, skips[0][1].Excluded)
	require.Empty(t, skips[0][1].Requires)
	_, err = rig.svc.PreviewDeleteRule(t.Context(), instances[1].ID, rule, 10, 0, "needed")
	require.ErrorIs(t, err, ErrInstanceExcluded)
	preview, err := rig.svc.PreviewDeleteRule(t.Context(), instances[0].ID, rule, 10, 0, "needed")
	require.NoError(t, err)
	require.NotNil(t, preview.Skipped)
	rig.stubs[1].mu.Lock()
	requests := rig.stubs[1].requests
	rig.stubs[1].mu.Unlock()
	require.Zero(t, requests)
}

func TestUnreadableSelectionDoesNotStopOtherRules(t *testing.T) {
	rig := newGlobalRig(t)
	rig.svc.cfg.InstanceSelection = true
	rig.onInstance(0, "Local", uploadLimit(200))
	broken := rig.global("Broken", uploadLimit(100))
	_, err := rig.db.ExecContext(t.Context(), `UPDATE automations SET instance_selection = ? WHERE id = ?`, `{"mode":"unknown"}`, broken.ID)
	require.NoError(t, err)
	rig.tick(0)
	rig.tick(1)
	require.Equal(t, []string{limitOf(200)}, rig.written(0, "torrents/setUploadLimit", "limit"))
	require.Empty(t, rig.stubs[1].recordedWrites())
}

func TestGlobalInstanceConditionalScoreOrder(t *testing.T) {
	torrents := []stubTorrent{{hash: sharedHash, name: "First", tags: "first"}, {hash: parityHash, name: "Second", tags: "second"}}
	a, _ := newWriteStub(t, torrents)
	b, _ := newWriteStub(t, torrents)
	svc, db, ids := newStubService(t, sharedFilesMatcher{}, a, b)
	svc.cfg.InstanceSelection = true
	instances, err := svc.instanceStore.List(t.Context())
	require.NoError(t, err)
	rig := &globalRig{t: t, svc: svc, db: db, rules: models.NewAutomationStore(db), instances: ids, stubs: []*stubQbt{a, b}}
	rule := rig.global("Priority", deleteAbove("1"))
	score := func(op models.ConditionOperator, tag string) models.ScoreRule {
		return models.ScoreRule{Type: models.ScoreRuleTypeConditional, Conditional: &models.ConditionalScoreRule{
			Score: 5, Condition: &RuleCondition{Operator: OperatorAnd, Conditions: []*RuleCondition{
				{Field: models.FieldInstance, Operator: op, Instances: []models.InstanceReference{{Key: instances[0].SelectionKey}}},
				tagsContain(tag),
			}},
		}}
	}
	rule.SortingConfig = &models.SortingConfig{SchemaVersion: "1", Type: models.SortingTypeScore, Direction: models.SortDirectionDESC, ScoreRules: []models.ScoreRule{score(OperatorEqual, "first"), score(OperatorNotEqual, "second")}}
	rule, err = rig.rules.Update(t.Context(), rule)
	require.NoError(t, err)
	original := rule.SortingConfig.ScoreRules[0].Conditional.Condition
	changed := score(OperatorEqual, "first").Conditional.Condition
	require.True(t, conditionEqual(original, changed))
	changed.Conditions[0].Instances[0].Key = instances[1].SelectionKey
	require.False(t, conditionEqual(original, changed))
	for i, hash := range []string{sharedHash, parityHash} {
		preview, err := svc.PreviewDeleteRule(t.Context(), ids[i], rule, 10, 0, "needed")
		require.NoError(t, err)
		require.Len(t, preview.Examples, 2)
		require.Equal(t, hash, preview.Examples[0].Hash)
		require.Equal(t, new(5.0), preview.Examples[0].Score)
		require.Equal(t, new(0.0), preview.Examples[1].Score)
	}
}

func TestGlobalInstanceConditionBlocksWholeRule(t *testing.T) {
	for _, score := range []bool{false, true} {
		t.Run(map[bool]string{false: "unused alternative", true: "negative score"}[score], func(t *testing.T) {
			rig := newGlobalRig(t)
			instances, err := rig.svc.instanceStore.List(t.Context())
			require.NoError(t, err)
			other := instances[1]
			condition := &RuleCondition{Field: models.FieldInstance, Operator: OperatorNotEqual, Instances: []models.InstanceReference{{Key: other.SelectionKey, Name: other.Name}}}
			rule := rig.global("Scoped", uploadLimit(100))
			if score {
				rule.SortingConfig = &models.SortingConfig{SchemaVersion: "1", Type: models.SortingTypeScore, Direction: models.SortDirectionDESC, ScoreRules: []models.ScoreRule{{Type: models.ScoreRuleTypeConditional, Conditional: &models.ConditionalScoreRule{Condition: condition, Score: 1}}}}
			} else {
				rule.Conditions.SpeedLimits.Condition = &RuleCondition{Operator: OperatorOr, Conditions: []*RuleCondition{{Field: FieldRatio, Operator: OperatorGreaterThan, Value: "1"}, condition}}
			}
			rule, err = rig.rules.Update(t.Context(), rule)
			require.NoError(t, err)
			rig.tick(0)
			runs, err := rig.svc.ApplyGlobalRuleNow(t.Context(), rule)
			require.NoError(t, err)
			require.Equal(t, InstanceExcluded, runs[0].Status)
			require.Empty(t, rig.stubs[0].recordedWrites())
			rig.svc.cfg.InstanceSelection = true
			_, err = rig.svc.instanceStore.SetActiveState(t.Context(), other.ID, false)
			require.NoError(t, err)
			draft := *rule
			draft.ID = 0
			activities, err := rig.svc.ApplyRuleDryRun(t.Context(), instances[0].ID, &draft)
			require.NoError(t, err)
			require.NotEmpty(t, activities)
			require.Equal(t, models.ActivityOutcomeDryRun, activities[0].Outcome)
			require.Equal(t, models.ActivityActionSpeedLimitsChanged, activities[0].Action)
			require.Empty(t, rig.stubs[0].recordedWrites())
			rig.tick(0)
			require.Equal(t, []string{limitOf(100)}, rig.written(0, "torrents/setUploadLimit", "limit"))
			require.NoError(t, rig.svc.instanceStore.Delete(t.Context(), other.ID))
			skips, _, err := rig.svc.CheckGlobalRule(t.Context(), rule)
			require.NoError(t, err)
			require.Len(t, skips, 1)
			require.Contains(t, skips[0].Requires, other.SelectionKey)
			duplicate := *rule
			duplicate.ID = 0
			duplicate.InstanceSelection.Mode = ""
			require.ErrorContains(t, rig.svc.ResolveSelection(t.Context(), &duplicate, nil, true), other.SelectionKey)
			duplicate.InstanceSelection.Mode = models.SelectAll
			require.ErrorContains(t, rig.svc.ResolveSelection(t.Context(), &duplicate, nil, true), other.SelectionKey)
			duplicate.Enabled = false
			require.NoError(t, rig.svc.ResolveSelection(t.Context(), &duplicate, nil, true))
			_, err = rig.svc.ApplyRuleDryRun(t.Context(), instances[0].ID, &draft)
			require.ErrorContains(t, err, other.SelectionKey)
			rig.onInstance(0, "Local", uploadLimit(50))
			rig.svc.applyAll(t.Context())
			require.Equal(t, []string{limitOf(100), limitOf(50)}, rig.written(0, "torrents/setUploadLimit", "limit"))
			require.True(t, slices.ContainsFunc(rig.activity(0), func(line *models.AutomationActivity) bool {
				return line.Action == models.ActivityActionRuleSkipped && strings.Contains(string(line.Details), other.SelectionKey)
			}))
			runs, err = rig.svc.ApplyGlobalRuleNow(t.Context(), rule)
			require.NoError(t, err)
			require.Equal(t, InstanceFailed, runs[0].Status)
			require.Contains(t, runs[0].Reason, other.Name)
			require.Contains(t, runs[0].Reason, other.SelectionKey)
		})
	}
}

func TestGlobalDeletePreviewRequiresSelectedInstanceAndTorrentCheck(t *testing.T) {
	rig := newGlobalRig(t)
	rig.svc.cfg.InstanceSelection = true
	instances, err := rig.svc.instanceStore.List(t.Context())
	require.NoError(t, err)
	ref := models.InstanceReference{Key: instances[0].SelectionKey}
	condition := &RuleCondition{Field: models.FieldInstance, Operator: OperatorEqual, Instances: []models.InstanceReference{ref}}
	for range maxConditionDepth {
		condition = &RuleCondition{Operator: OperatorAnd, Conditions: []*RuleCondition{condition}}
	}
	rule := &models.Automation{Owner: models.GlobalRuleOwner(), Conditions: deleteWhen(DeleteModeKeepFiles, condition)}
	preview := func(ctx context.Context, id int) error {
		t.Helper()
		_, err := rig.svc.PreviewDeleteRule(ctx, id, rule, 10, 0, "needed")
		return err
	}
	require.ErrorContains(t, preview(t.Context(), instances[0].ID), "torrent field")
	condition.Conditions = append(condition.Conditions, tagsContain("match"))
	rule.InstanceSelection = models.InstanceSelection{Mode: models.SelectOnly, Instances: []models.InstanceReference{ref}}
	require.ErrorIs(t, preview(t.Context(), instances[1].ID), ErrInstanceExcluded)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	require.ErrorIs(t, preview(ctx, instances[0].ID), context.Canceled)
}

type onRuleActivity func(activity.Event)

func (f onRuleActivity) Publish(event activity.Event) { f(event) }

func TestGlobalRuleAddedDuringPassSeesNewInstance(t *testing.T) {
	rig := newGlobalRig(t)
	rig.svc.cfg.InstanceSelection = true
	rig.onInstance(0, "First", uploadLimit(100))
	rig.svc.SetActivityPublisher(onRuleActivity(func(event activity.Event) {
		if event.InstanceID != rig.instances[0] {
			return
		}
		third, err := rig.svc.instanceStore.Create(t.Context(), "Third", rig.stubs[0].url, "", "", nil, nil, false, nil)
		require.NoError(t, err)
		actions := uploadLimit(200)
		actions.SpeedLimits.Condition = &RuleCondition{
			Field: models.FieldInstance, Operator: OperatorNotEqual,
			Instances: []models.InstanceReference{{Key: third.SelectionKey}},
		}
		rig.global("Except third", actions)
	}))
	rig.svc.applyAll(t.Context())
	require.Equal(t, []string{limitOf(200)}, rig.written(1, "torrents/setUploadLimit", "limit"))
}
