// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"encoding/json/v2"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func deleteWhen(mode string, cond *models.RuleCondition) *models.ActionConditions {
	return &models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, Mode: mode, Condition: cond}}
}

func TestAGlobalRuleSkipsAnInstanceThatCannotRunIt(t *testing.T) {
	ratioAbove := &models.RuleCondition{Field: FieldRatio, Operator: OperatorGreaterThan, Value: "1"}
	freeSpaceBelow := &models.RuleCondition{Field: FieldFreeSpace, Operator: OperatorLessThan, Value: "100"}
	for _, tc := range []struct {
		name       string
		conditions *models.ActionConditions
		source     *models.FreeSpaceSource
		want       RuleSkip
		onlyFirst  bool
	}{
		{name: "a field that needs a newer qBittorrent",
			conditions: deleteWhen(DeleteModeKeepFiles, &models.RuleCondition{Field: FieldIsUnregistered, Operator: OperatorEqual, Value: "true"}),
			want:       RuleSkip{Field: "IS_UNREGISTERED", Requires: "qBittorrent 5.1+"}, onlyFirst: true},
		{name: "a field that needs filesystem access",
			conditions: deleteWhen(DeleteModeKeepFiles, &models.RuleCondition{Field: FieldHasMissingFiles, Operator: OperatorEqual, Value: "true"}),
			want:       RuleSkip{Field: "HAS_MISSING_FILES", Requires: "filesystem access"}},
		{name: "a field that needs Local Filesystem Access",
			conditions: deleteWhen(DeleteModeKeepFiles, &models.RuleCondition{Field: FieldHardlinkScope, Operator: OperatorEqual, Value: "none"}),
			want:       RuleSkip{Field: "HARDLINK_SCOPE", Requires: "local filesystem access"}},
		{name: "a delete with includeHardlinks",
			conditions: &models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, Mode: DeleteModeWithFilesIncludeCrossSeeds, IncludeHardlinks: true, Condition: ratioAbove}},
			want:       RuleSkip{Field: "includeHardlinks", Requires: "local filesystem access"}},
		{name: "a free space source that reads a path",
			conditions: deleteWhen(models.DeleteModeWithFiles, freeSpaceBelow),
			source:     &models.FreeSpaceSource{Type: models.FreeSpaceSourcePath, Path: "/data"},
			want:       RuleSkip{Field: "FREE_SPACE", Requires: "filesystem access"}},
		{name: "a free space source that reads an allowance",
			conditions: deleteWhen(models.DeleteModeWithFiles, freeSpaceBelow),
			source:     &models.FreeSpaceSource{Type: models.FreeSpaceSourceAllowance, Path: "/data", AllowanceBytes: 1000},
			want:       RuleSkip{Field: "FREE_SPACE", Requires: requiresAllowanceAccess}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rig := newGlobalRig(t)
			rig.stubs[1].webAPIVersion = "2.11.4"
			conditions := tc.conditions
			conditions.SchemaVersion = "1"
			rule := &models.Automation{Owner: models.GlobalRuleOwner(), Name: tc.name, TrackerPattern: "*", Enabled: true, Notify: true, Conditions: conditions, FreeSpaceSource: tc.source}
			require.NoError(t, ValidateRule(rule, nil), "the Global rule saves")
			saved, err := rig.rules.Create(t.Context(), rule)
			require.NoError(t, err)

			rig.run(0)
			rig.run(1)
			skipped := []int{0}
			if !tc.onlyFirst {
				skipped = append(skipped, 1)
			}
			for _, instance := range skipped {
				lines := rig.activity(instance)
				require.Len(t, lines, 1, "instance %d", instance)
				require.Equal(t, models.ActivityActionRuleSkipped, lines[0].Action)
				var details RuleSkip
				require.NoError(t, json.Unmarshal(lines[0].Details, &details))
				require.Equal(t, tc.want, details)
			}
			require.Empty(t, rig.stubs[0].writtenHashes(), "the rule changes nothing where it cannot run")

			where, err := rig.svc.WhereRulesCannotRun(t.Context(), []*models.Automation{saved})
			require.NoError(t, err)
			var named []int
			for _, skip := range where[0] {
				require.Equal(t, tc.want, skip.RuleSkip)
				named = append(named, skip.InstanceID)
			}
			wantNamed := make([]int, 0, len(skipped))
			for _, instance := range skipped {
				wantNamed = append(wantNamed, rig.instances[instance])
			}
			require.Equal(t, wantNamed, named)

			preview, err := rig.svc.PreviewDeleteRule(t.Context(), rig.instances[0], saved, 10, 0, "needed")
			require.NoError(t, err)
			require.Equal(t, &tc.want, preview.Skipped)

			dry, err := rig.svc.ApplyRuleDryRun(t.Context(), rig.instances[0], saved)
			require.NoError(t, err)
			require.Len(t, dry, 1)
			require.Equal(t, models.ActivityActionRuleSkipped, dry[0].Action)
			require.Equal(t, models.ActivityOutcomeDryRun, dry[0].Outcome)
		})
	}
}

func TestAnInstanceRuleKeepsItsRefusalAtSave(t *testing.T) {
	rule := &models.Automation{Owner: models.InstanceRuleOwner(1), Name: "hardlinks", TrackerPattern: "*", Enabled: true,
		Conditions: deleteWhen(DeleteModeKeepFiles, &models.RuleCondition{Field: FieldHardlinkScope, Operator: OperatorEqual, Value: "none"})}
	require.EqualError(t, ValidateRule(rule, &models.Instance{ID: 1}), "This file condition requires Local Filesystem Access. Enable it in instance settings first.")
}

func TestRunNowOfAGlobalRuleAnswersForEachInstance(t *testing.T) {
	rig := newGlobalRig(t)
	rule := rig.global("Global limit", uploadLimit(100))
	rule.Enabled = false
	require.True(t, rig.svc.tryLockRun(rig.instances[1]))
	defer rig.svc.unlockRun(rig.instances[1])

	runs, err := rig.svc.ApplyGlobalRuleNow(t.Context(), rule)
	require.NoError(t, err)

	require.Len(t, runs, 2)
	require.Equal(t, rig.instances[0], runs[0].InstanceID)
	require.Equal(t, InstanceRan, runs[0].Status)
	require.Equal(t, rig.instances[1], runs[1].InstanceID)
	require.Equal(t, InstanceBusy, runs[1].Status)
	require.NotEmpty(t, runs[1].Reason)
	require.Equal(t, []string{limitOf(100)}, rig.written(0, "torrents/setUploadLimit", "limit"), "a rule that is turned off runs too")
	require.Empty(t, rig.written(1, "torrents/setUploadLimit", "limit"))
}
