// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"encoding/json/v2"
	"net/url"
	"path/filepath"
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
		{name: "a delete with includeHardlinks",
			conditions: &models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, Mode: DeleteModeWithFilesIncludeCrossSeeds, IncludeHardlinks: true, Condition: ratioAbove}},
			want:       RuleSkip{Field: "includeHardlinks", Requires: "local filesystem access"}},
		{name: "a free space source that reads a path",
			conditions: deleteWhen(models.DeleteModeWithFiles, freeSpaceBelow),
			source:     &models.FreeSpaceSource{Type: models.FreeSpaceSourcePath, Path: "/data"},
			want:       RuleSkip{Field: "FREE_SPACE", Requires: "filesystem access"}},
		{name: "a free space source that asks qBittorrent for a path",
			conditions: deleteWhen(models.DeleteModeWithFiles, freeSpaceBelow),
			source:     &models.FreeSpaceSource{Type: models.FreeSpaceSourceQbitPath, Path: "/data"},
			want:       RuleSkip{Field: "FREE_SPACE", Requires: "qBittorrent 5.3+"}},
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

func TestAccessSkipReadsWhatTheInstanceCanDo(t *testing.T) {
	missingFiles := &models.RuleCondition{Field: FieldHasMissingFiles, Operator: OperatorEqual, Value: "true"}
	hardlinkScope := &models.RuleCondition{Field: FieldHardlinkScope, Operator: OperatorEqual, Value: "none"}
	ratioAbove := &models.RuleCondition{Field: FieldRatio, Operator: OperatorGreaterThan, Value: "1"}
	local := &models.Instance{ID: 1, HasLocalFilesystemAccess: true}
	remote := &models.Instance{ID: 2, SSHHost: "seedbox.example.invalid", SSHKeyEncrypted: "key", SSHHostKeyEncrypted: "host", SSHTier: models.SSHTierSFTP}
	none := &models.Instance{ID: 3}
	global := func(conditions *models.ActionConditions) *models.Automation {
		return &models.Automation{Owner: models.GlobalRuleOwner(), Name: "rule", TrackerPattern: "*", Enabled: true, Conditions: conditions}
	}
	scoredBy := func(cond *models.RuleCondition) *models.Automation {
		rule := global(&models.ActionConditions{Pause: &models.PauseAction{Enabled: true, Condition: ratioAbove}})
		rule.SortingConfig = &models.SortingConfig{SchemaVersion: "1", Type: models.SortingTypeScore, Direction: models.SortDirectionDESC,
			ScoreRules: []models.ScoreRule{{Type: models.ScoreRuleTypeConditional, Conditional: &models.ConditionalScoreRule{Condition: cond, Score: 1}}}}
		return rule
	}
	pathSourceUnused := global(&models.ActionConditions{Pause: &models.PauseAction{Enabled: true, Condition: ratioAbove}})
	pathSourceUnused.FreeSpaceSource = &models.FreeSpaceSource{Type: models.FreeSpaceSourcePath, Path: "/data"}

	for _, tc := range []struct {
		name     string
		rule     *models.Automation
		instance *models.Instance
		want     *RuleSkip
	}{
		{"a field that needs filesystem access runs with SSH access", global(deleteWhen(DeleteModeKeepFiles, missingFiles)), remote, nil},
		{"a field that needs Local Filesystem Access skips with SSH access", global(deleteWhen(DeleteModeKeepFiles, hardlinkScope)), remote,
			&RuleSkip{Field: "HARDLINK_SCOPE", Requires: "local filesystem access"}},
		{"a field that needs Local Filesystem Access runs with it", global(deleteWhen(DeleteModeKeepFiles, hardlinkScope)), local, nil},
		{"includeHardlinks runs with Local Filesystem Access",
			global(&models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, Mode: DeleteModeWithFilesIncludeCrossSeeds, IncludeHardlinks: true, Condition: ratioAbove}}), local, nil},
		{"includeHardlinks on a turned-off delete does not stop the other actions",
			global(&models.ActionConditions{
				Pause:  &models.PauseAction{Enabled: true, Condition: ratioAbove},
				Delete: &models.DeleteAction{Mode: DeleteModeWithFilesIncludeCrossSeeds, IncludeHardlinks: true, Condition: ratioAbove},
			}), none, nil},
		{"a field in a score skips without access", scoredBy(missingFiles), none, &RuleSkip{Field: "HAS_MISSING_FILES", Requires: "filesystem access"}},
		{"a path free space source that no condition reads does not skip", pathSourceUnused, none, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			skip, ok := accessSkipOf(tc.rule, tc.instance)
			if tc.want == nil {
				require.False(t, ok, "skipped with %+v", skip)
				return
			}
			require.True(t, ok)
			require.Equal(t, *tc.want, skip)
		})
	}
}

func TestAGlobalRuleRunsOnAnInstanceWithLocalAccess(t *testing.T) {
	stub := newStubQbt(t, "{}")
	stub.localFS = true
	svc, _, instances := newStubService(t, sharedFilesMatcher{}, stub)
	rule := &models.Automation{Owner: models.GlobalRuleOwner(), Name: "missing files", TrackerPattern: "*", Enabled: true,
		Conditions: deleteWhen(DeleteModeKeepFiles, &models.RuleCondition{Field: FieldHasMissingFiles, Operator: OperatorEqual, Value: "true"})}

	preview, err := svc.PreviewDeleteRule(t.Context(), instances[0], rule, 10, 0, "")
	require.NoError(t, err)
	require.Nil(t, preview.Skipped)
}

func TestAGlobalRuleKeepsTheShapeChecks(t *testing.T) {
	freeSpaceBelow := &models.RuleCondition{Field: FieldFreeSpace, Operator: OperatorLessThan, Value: "100"}
	ratioAbove := &models.RuleCondition{Field: FieldRatio, Operator: OperatorGreaterThan, Value: "1"}
	withSource := func(source *models.FreeSpaceSource) *models.Automation {
		return &models.Automation{Owner: models.GlobalRuleOwner(), Name: "rule", TrackerPattern: "*", Enabled: true,
			Conditions: deleteWhen(models.DeleteModeWithFiles, freeSpaceBelow), FreeSpaceSource: source}
	}
	for _, tc := range []struct {
		name    string
		rule    *models.Automation
		refusal string
	}{
		{"includeHardlinks needs the mode that includes cross-seeds",
			&models.Automation{Owner: models.GlobalRuleOwner(), Name: "rule", TrackerPattern: "*", Enabled: true,
				Conditions: &models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, Mode: models.DeleteModeWithFiles, IncludeHardlinks: true, Condition: ratioAbove}}},
			"includeHardlinks is only valid when delete mode is 'Remove with files (include cross-seeds)'"},
		{"a path source needs an absolute path", withSource(&models.FreeSpaceSource{Type: models.FreeSpaceSourcePath, Path: "data"}),
			"Free space path must be an absolute path (start with /)"},
		{"an allowance needs bytes", withSource(&models.FreeSpaceSource{Type: models.FreeSpaceSourceAllowance, Path: "/data"}),
			"Free space allowance must be above 0"},
		{"an allowance needs an absolute path", withSource(&models.FreeSpaceSource{Type: models.FreeSpaceSourceAllowance, Path: "data", AllowanceBytes: 1}),
			"Free space path must be an absolute path (start with /)"},
		{"a qBittorrent path source needs a path", withSource(&models.FreeSpaceSource{Type: models.FreeSpaceSourceQbitPath}),
			"Free space path source requires a path"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.EqualError(t, ValidateRule(tc.rule, nil), tc.refusal)
		})
	}
	require.NoError(t, ValidateRule(withSource(&models.FreeSpaceSource{Type: models.FreeSpaceSourceAllowance, Path: "/data", AllowanceBytes: 1}), nil))
}

func TestRunNowOfAGlobalRuleReportsAFailedAction(t *testing.T) {
	rig := newGlobalRig(t)
	rule := rig.global("Global limit", uploadLimit(100))
	rig.stubs[0].refuse = func(path string, _ url.Values) bool { return path == "torrents/setUploadLimit" }

	runs, err := rig.svc.ApplyGlobalRuleNow(t.Context(), rule)
	require.NoError(t, err)

	require.Equal(t, InstanceFailed, runs[0].Status)
	require.NotEmpty(t, runs[0].Activities, "the lines of the run stay")
	require.Equal(t, InstanceRan, runs[1].Status)
}

func TestAGlobalRuleWhoseFreeSpaceFolderIsMissingLeavesTheOtherRulesToRun(t *testing.T) {
	rig := newGlobalRig(t)
	_, err := rig.db.ExecContext(t.Context(), `UPDATE instances SET has_local_filesystem_access = 1`)
	require.NoError(t, err)
	rule := rig.global("Free space", deleteWhen(models.DeleteModeWithFiles, &models.RuleCondition{Field: FieldFreeSpace, Operator: OperatorLessThan, Value: "100"}))
	rule.FreeSpaceSource = &models.FreeSpaceSource{Type: models.FreeSpaceSourcePath, Path: filepath.Join(t.TempDir(), "missing")}
	rule.IntervalSeconds = new(0)
	_, err = rig.rules.Update(t.Context(), rule)
	require.NoError(t, err)
	rig.onInstance(0, "Instance limit", uploadLimit(200))

	rig.tick(0)
	rig.tick(0)

	require.Equal(t, []string{limitOf(200)}, rig.written(0, "torrents/setUploadLimit", "limit"))
	var skips []*models.AutomationActivity
	for _, line := range rig.activity(0) {
		if line.Action == models.ActivityActionRuleSkipped {
			skips = append(skips, line)
		}
	}
	require.Len(t, skips, 1, "a later tick writes no second line")
	var details RuleSkip
	require.NoError(t, json.Unmarshal(skips[0].Details, &details))
	require.Equal(t, string(FieldFreeSpace), details.Field)

	preview, err := rig.svc.PreviewDeleteRule(t.Context(), rig.instances[0], rule, 10, 0, "needed")
	require.NoError(t, err)
	require.Equal(t, &details, preview.Skipped)

	runs, err := rig.svc.ApplyGlobalRuleNow(t.Context(), rule)
	require.NoError(t, err)
	require.Len(t, runs[0].Activities, 1)
	require.Equal(t, models.ActivityActionRuleSkipped, runs[0].Activities[0].Action)
	require.True(t, runs[0].Activities[0].RuleGlobal, "the answer labels the line of a Global rule")
}

func TestDryRunOfAGlobalRuleWithAMissingFreeSpaceFolderReportsNoMatchAndTheSkip(t *testing.T) {
	rig := newGlobalRig(t)
	_, err := rig.db.ExecContext(t.Context(), `UPDATE instances SET has_local_filesystem_access = 1`)
	require.NoError(t, err)
	rule := rig.global("Free space", deleteWhen(models.DeleteModeWithFiles, &models.RuleCondition{Field: FieldFreeSpace, Operator: OperatorLessThan, Value: "100"}))
	rule.FreeSpaceSource = &models.FreeSpaceSource{Type: models.FreeSpaceSourcePath, Path: filepath.Join(t.TempDir(), "missing")}

	lines, err := rig.svc.ApplyRuleDryRun(t.Context(), rig.instances[0], rule)

	require.NoError(t, err)
	require.Len(t, lines, 2)
	require.Equal(t, models.ActivityActionDryRunNoMatch, lines[0].Action)
	require.Equal(t, models.ActivityActionRuleSkipped, lines[1].Action)
	require.Len(t, rig.activity(0), 2)
}
