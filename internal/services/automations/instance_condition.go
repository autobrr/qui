// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/autobrr/qui/internal/models"
)

func instanceConditions(rule *models.Automation) []*RuleCondition {
	var conditions []*RuleCondition
	var visit func(*RuleCondition)
	visit = func(c *RuleCondition) {
		if c == nil {
			return
		}
		if c.Field == models.FieldInstance || c.Instances != nil {
			conditions = append(conditions, c)
		}
		for _, child := range c.Conditions {
			visit(child)
		}
	}
	for action := range rule.Conditions.Conditions() {
		visit(action.Condition)
	}
	if rule.SortingConfig != nil {
		for _, score := range rule.SortingConfig.ScoreRules {
			if score.Conditional != nil {
				visit(score.Conditional.Condition)
			}
		}
	}
	return conditions
}

func validateInstanceConditions(rule *models.Automation, conditions []*RuleCondition) error {
	if len(conditions) == 0 {
		return nil
	}
	if !rule.Owner.Global() {
		return ruleError("Only a Global rule can use an Instance condition")
	}
	for _, c := range conditions {
		if c.Field != models.FieldInstance || len(c.Conditions) != 0 || c.Value != "" || c.Regex || c.MinValue != nil || c.MaxValue != nil || c.GroupID != "" {
			return ruleError("Use instances only on an INSTANCE condition, without a separate value")
		}
		if !slices.Contains(equalOperators, c.Operator) || len(c.Instances) == 0 {
			return ruleError("An Instance condition needs EQUAL or NOT_EQUAL and at least one instance")
		}
		seen := make(map[string]bool, len(c.Instances))
		for _, ref := range c.Instances {
			if ref.Key == "" || seen[ref.Key] {
				return ruleError("Give each instance key once in an Instance condition")
			}
			seen[ref.Key] = true
		}
	}
	if rule.Conditions != nil {
		if del := rule.Conditions.Delete; del != nil && del.Enabled && canMatch(del.Condition, true, 0, withoutTorrent) {
			return ruleError("Every branch of a Delete action must check a torrent field")
		}
	}
	return nil
}

func withoutTorrent(c *RuleCondition, _ bool) bool {
	return c.Field == models.FieldInstance || c.Field == FieldFreeSpace || strings.HasPrefix(string(c.Field), "SYSTEM_")
}

func canMatch(c *RuleCondition, want bool, depth int, possible func(*RuleCondition, bool) bool) bool {
	if c == nil || depth > maxConditionDepth {
		return !want
	}
	want = want != c.Negate
	if !c.IsGroup() {
		return possible(c, want)
	}
	all := (c.Operator == OperatorAnd) == want
	for _, child := range c.Conditions {
		if canMatch(child, want, depth+1, possible) != all {
			return !all
		}
	}
	return all
}

func instanceMatches(c *RuleCondition, key string) bool {
	listed := slices.ContainsFunc(c.Instances, func(ref models.InstanceReference) bool { return ref.Key == key })
	return listed != (c.Operator == OperatorNotEqual)
}

func fullTagCannotMatch(rule *models.Automation, key string) bool {
	for _, tag := range rule.Conditions.TagActions() {
		if !tagActionHasTags(tag) || tag.Mode != "" && tag.Mode != models.TagModeFull || !ConditionUsesField(tag.Condition, models.FieldInstance) {
			continue
		}
		if !canMatch(tag.Condition, true, 0, func(c *RuleCondition, want bool) bool {
			return c.Field != models.FieldInstance || instanceMatches(c, key) == want
		}) {
			return true
		}
	}
	return false
}

func refreshReferences(refs []models.InstanceReference, names map[string]string) {
	for i, ref := range refs {
		name, ok := names[ref.Key]
		if ok {
			refs[i].Name = name
		}
		refs[i].Missing = !ok
	}
}

func resolveConditionReferences(conditions []*RuleCondition, current map[string]string, stored *models.Automation, enabled bool) error {
	for _, c := range conditions {
		refreshReferences(c.Instances, current)
	}
	err := missingConditionInstance(conditions, current)
	if err == nil || enabled || stored == nil {
		return err
	}
	previous := make(map[string]string)
	for _, c := range instanceConditions(stored) {
		for _, ref := range c.Instances {
			previous[ref.Key] = ref.Name
		}
	}
	for _, c := range conditions {
		for i, ref := range c.Instances {
			if ref.Missing {
				name, found := previous[ref.Key]
				if !found {
					return err
				}
				c.Instances[i].Name = name
			}
		}
	}
	return nil
}

func missingConditionInstance(conditions []*RuleCondition, names map[string]string) error {
	for _, c := range conditions {
		for _, ref := range c.Instances {
			if _, ok := names[ref.Key]; !ok {
				return ruleError(fmt.Sprintf("Instance condition refers to a missing instance %q (key %s)", ref.Name, ref.Key))
			}
		}
	}
	return nil
}

func (s *Service) skipUnresolvedInstances(ctx context.Context, instanceID int, rules []*models.Automation, force bool) ([]*models.Automation, error) {
	var names map[string]string
	var skipped []*models.AutomationActivity
	for i, rule := range rules {
		if !rule.Enabled {
			continue
		}
		conditions := instanceConditions(rule)
		if len(conditions) == 0 {
			continue
		}
		if !s.cfg.InstanceSelection {
			rules[i] = nil
			continue
		}
		if names == nil {
			instances, err := s.instanceStore.List(ctx)
			if err != nil {
				return nil, err
			}
			names = instanceNames(instances)
		}
		err := validateInstanceConditions(rule, conditions)
		if err == nil {
			err = missingConditionInstance(conditions, names)
		}
		if err != nil {
			skip := skippedRule{Field: string(models.FieldInstance), Requires: err.Error(), rule: ruleRef{id: rule.ID, name: rule.Name}}
			skipped = append(skipped, s.recordRuleSkips(ctx, instanceID, []skippedRule{skip}, force, rule.DryRun)...)
			rules[i] = nil
		}
	}
	s.publishActivity(instanceID, skipped)
	return slices.DeleteFunc(rules, func(rule *models.Automation) bool { return rule == nil }), nil
}
