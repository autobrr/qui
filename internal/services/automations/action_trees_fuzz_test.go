// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"regexp"
	"strconv"
	"testing"

	"github.com/autobrr/qui/internal/models"
)

type fuzzAction struct {
	path string
	set  func(ac *models.ActionConditions, enabled bool, cond *models.RuleCondition)
}

var fuzzActions = []fuzzAction{
	{"/conditions/speedLimits/condition", func(ac *models.ActionConditions, enabled bool, cond *models.RuleCondition) {
		ac.SpeedLimits = &models.SpeedLimitAction{Enabled: enabled, Condition: cond}
	}},
	{"/conditions/shareLimits/condition", func(ac *models.ActionConditions, enabled bool, cond *models.RuleCondition) {
		ac.ShareLimits = &models.ShareLimitsAction{Enabled: enabled, Condition: cond}
	}},
	{"/conditions/pause/condition", func(ac *models.ActionConditions, enabled bool, cond *models.RuleCondition) {
		ac.Pause = &models.PauseAction{Enabled: enabled, Condition: cond}
	}},
	{"/conditions/resume/condition", func(ac *models.ActionConditions, enabled bool, cond *models.RuleCondition) {
		ac.Resume = &models.ResumeAction{Enabled: enabled, Condition: cond}
	}},
	{"/conditions/recheck/condition", func(ac *models.ActionConditions, enabled bool, cond *models.RuleCondition) {
		ac.Recheck = &models.RecheckAction{Enabled: enabled, Condition: cond}
	}},
	{"/conditions/reannounce/condition", func(ac *models.ActionConditions, enabled bool, cond *models.RuleCondition) {
		ac.Reannounce = &models.ReannounceAction{Enabled: enabled, Condition: cond}
	}},
	{"/conditions/delete/condition", func(ac *models.ActionConditions, enabled bool, cond *models.RuleCondition) {
		ac.Delete = &models.DeleteAction{Enabled: enabled, Mode: DeleteModeKeepFiles, Condition: cond}
	}},
	{"/conditions/tags/0/condition", func(ac *models.ActionConditions, enabled bool, cond *models.RuleCondition) {
		ac.Tags = []*models.TagAction{{Enabled: enabled, Tags: []string{"fuzz"}, Mode: "add", Condition: cond}}
	}},
	{"/conditions/category/condition", func(ac *models.ActionConditions, enabled bool, cond *models.RuleCondition) {
		ac.Category = &models.CategoryAction{Enabled: enabled, Category: "fuzz", Condition: cond}
	}},
	{"/conditions/move/condition", func(ac *models.ActionConditions, enabled bool, cond *models.RuleCondition) {
		ac.Move = &models.MoveAction{Enabled: enabled, Path: "/data/fuzz", Condition: cond}
	}},
	{"/conditions/externalProgram/condition", func(ac *models.ActionConditions, enabled bool, cond *models.RuleCondition) {
		ac.ExternalProgram = &models.ExternalProgramAction{Enabled: enabled, Condition: cond}
	}},
	{"/conditions/autoManagement/condition", func(ac *models.ActionConditions, enabled bool, cond *models.RuleCondition) {
		ac.AutoManagement = &models.AutoManagementAction{Enabled: enabled, Condition: cond}
	}},
	{"/conditions/exportToInstance/condition", func(ac *models.ActionConditions, enabled bool, cond *models.RuleCondition) {
		ac.ExportToInstance = &models.ExportToInstanceAction{Enabled: enabled, Condition: cond}
	}},
	{"/conditions/transferToInstance/condition", func(ac *models.ActionConditions, enabled bool, cond *models.RuleCondition) {
		ac.TransferToInstance = &models.TransferToInstanceAction{Enabled: enabled, Condition: cond}
	}},
}

func fuzzActionRuns(action fuzzAction, enabled bool) bool {
	return enabled || action.path == "/conditions/autoManagement/condition"
}

func fuzzFillerLeaf(field ConditionField) *models.RuleCondition {
	return &models.RuleCondition{Field: field, Operator: models.OperatorContains, Value: "filler"}
}

func fuzzConditionTree(shape []byte, leaf *models.RuleCondition, filler ConditionField) (*models.RuleCondition, string) {
	if len(shape) > maxConditionDepth {
		shape = shape[:maxConditionDepth]
	}
	root, suffix := leaf, ""
	for _, b := range shape {
		operator := models.OperatorAnd
		if b&1 == 1 {
			operator = models.OperatorOr
		}
		siblings := int(b>>2&3) + 1
		at := int(b>>4) % siblings
		group := &models.RuleCondition{Operator: operator, Negate: b&2 == 2}
		for i := range siblings {
			if i == at {
				group.Conditions = append(group.Conditions, root)
				continue
			}
			group.Conditions = append(group.Conditions, fuzzFillerLeaf(filler))
		}
		root, suffix = group, "/conditions/"+strconv.Itoa(at)+suffix
	}
	return root, suffix
}

func FuzzConditionRegexErrorsFindsAnInvalidRegexInEveryAction(f *testing.F) {
	for i := range fuzzActions {
		f.Add(uint8(i), true, false, []byte{}, "(")
		f.Add(uint8(i), false, true, []byte{0x05, 0x2c}, "[a-")
	}
	f.Add(uint8(11), true, true, []byte{0x00}, "a**")
	f.Add(uint8(12), true, false, []byte{0x3f, 0x01, 0x10}, `\p{Bogus}`)
	f.Fuzz(func(t *testing.T, actionIndex uint8, enabled, matchesOperator bool, shape []byte, pattern string) {
		if pattern == "" {
			t.Skip()
		}
		if _, err := regexp.Compile("(?i)" + pattern); err == nil {
			t.Skip()
		}
		action := fuzzActions[int(actionIndex)%len(fuzzActions)]
		leaf := &models.RuleCondition{Field: FieldName, Operator: models.OperatorContains, Regex: true, Value: pattern}
		if matchesOperator {
			leaf.Operator, leaf.Regex = models.OperatorMatches, false
		}
		tree, suffix := fuzzConditionTree(shape, leaf, FieldCategory)
		var ac models.ActionConditions
		action.set(&ac, enabled, tree)

		errs := ConditionRegexErrors(&ac)
		if len(errs) != 1 {
			t.Fatalf("an invalid regex %q in %s%s gives %d errors, want 1: %+v", pattern, action.path, suffix, len(errs), errs)
		}
		if want := action.path + suffix; errs[0].Path != want || errs[0].Pattern != pattern {
			t.Fatalf("an invalid regex %q in %s gives the error at %q with pattern %q", pattern, want, errs[0].Path, errs[0].Pattern)
		}
	})
}

var fuzzUsedFields = []ConditionField{
	FieldName, FieldTags, FieldState, FieldRatio, FieldFreeSpace, FieldHardlinkScope,
	FieldHasMissingFiles, FieldIsUnregistered, models.FieldIsGrouped, FieldExistsOnOtherInstance,
}

func FuzzRuleUsesConditionFindsAFieldInEveryAction(f *testing.F) {
	for i := range fuzzActions {
		f.Add(uint8(i), true, uint8(i), []byte{}, uint8(0), false)
		f.Add(uint8(i), true, uint8(i+1), []byte{0x19, 0x06}, uint8(i), true)
		f.Add(uint8(i), false, uint8(i), []byte{0x01}, uint8(3), false)
	}
	f.Fuzz(func(t *testing.T, actionIndex uint8, enabled bool, fieldIndex uint8, shape []byte, otherIndex uint8, withOther bool) {
		action := fuzzActions[int(actionIndex)%len(fuzzActions)]
		field := fuzzUsedFields[int(fieldIndex)%len(fuzzUsedFields)]
		filler := FieldCategory
		if field == filler {
			filler = FieldName
		}
		tree, suffix := fuzzConditionTree(shape, &models.RuleCondition{Field: field, Operator: models.OperatorEqual, Value: "fuzz"}, filler)
		ac := &models.ActionConditions{}
		if other := fuzzActions[int(otherIndex)%len(fuzzActions)]; withOther && other.path != action.path {
			other.set(ac, true, fuzzFillerLeaf(filler))
		}
		action.set(ac, enabled, tree)
		rule := &models.Automation{ID: 1, Enabled: true, Conditions: ac}

		want := fuzzActionRuns(action, enabled)
		if got := ruleUsesCondition(rule, field); got != want {
			t.Fatalf("%s in %s%s (enabled %t): ruleUsesCondition = %t, want %t", field, action.path, suffix, enabled, got, want)
		}
		if ruleUsesCondition(rule, FieldComment) {
			t.Fatalf("%s is in no condition of the rule, yet ruleUsesCondition reports it", FieldComment)
		}
	})
}
