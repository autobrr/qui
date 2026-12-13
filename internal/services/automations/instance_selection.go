// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"
	"errors"
	"slices"

	"github.com/autobrr/qui/internal/models"
)

var ErrInstanceExcluded = errors.New("instance excluded by the Global rule")

func (s *Service) InstanceSelectionEnabled() bool {
	return s != nil && s.cfg.InstanceSelection
}

func (s *Service) selects(rule *models.Automation, instance *models.Instance) bool {
	selection := rule.InstanceSelection
	return !selection.Restricted() || (s.cfg.InstanceSelection && instance != nil && selection.Includes(instance.SelectionKey))
}

func (s *Service) requireSelected(ctx context.Context, instanceID int, rule *models.Automation) error {
	if !rule.InstanceSelection.Restricted() {
		return nil
	}
	if !s.cfg.InstanceSelection {
		return ErrInstanceExcluded
	}
	instance, err := s.instanceStore.Get(ctx, instanceID)
	if err != nil {
		return err
	}
	if !s.selects(rule, instance) {
		return ErrInstanceExcluded
	}
	return nil
}

func (s *Service) selectedRules(ctx context.Context, instance *models.Instance, rules []*models.Automation) ([]*models.Automation, error) {
	if !slices.ContainsFunc(rules, func(rule *models.Automation) bool { return rule.InstanceSelection.Restricted() }) {
		return rules, nil
	}
	if s.cfg.InstanceSelection && instance.SelectionKey == "" {
		var err error
		instance, err = s.instanceStore.Get(ctx, instance.ID)
		if err != nil {
			return nil, err
		}
	}
	return slices.DeleteFunc(rules, func(rule *models.Automation) bool { return !s.selects(rule, instance) }), nil
}

func validateSelectionOwner(rule *models.Automation) error {
	if !rule.Owner.Global() && rule.InstanceSelection.Mode != "" {
		return ruleError("Only a Global rule can select instances")
	}
	return nil
}

func (s *Service) ResolveSelection(ctx context.Context, rule, stored *models.Automation, save bool) error {
	selection := &rule.InstanceSelection
	if selection.Mode == "" && stored != nil {
		*selection = stored.InstanceSelection
		selection.Instances = slices.Clone(selection.Instances)
	}
	if selection.Mode == "" {
		return nil
	}
	if err := validateSelectionOwner(rule); err != nil {
		return err
	}
	if !s.InstanceSelectionEnabled() {
		return ruleError("Instance selection is off")
	}
	if !selection.Restricted() || !save {
		return nil
	}
	instances, err := s.instanceStore.List(ctx)
	if err != nil {
		return err
	}
	if stored == nil && !rule.Enabled {
		stored, err = s.sourceOfSelectionCopy(ctx, *selection)
		if err != nil {
			return err
		}
	}
	current := instanceNames(instances)
	previous := make(map[string]string)
	if stored != nil {
		for _, ref := range stored.InstanceSelection.Instances {
			previous[ref.Key] = ref.Name
		}
	}
	for i, ref := range selection.Instances {
		name, exists := current[ref.Key]
		if !exists {
			var saved bool
			name, saved = previous[ref.Key]
			if !saved {
				return ruleError("Unknown instance key in instanceSelection")
			}
		}
		selection.Instances[i] = models.InstanceReference{Key: ref.Key, Name: name, Missing: !exists}
	}
	if rule.Enabled && !slices.ContainsFunc(instances, func(instance *models.Instance) bool { return selection.Includes(instance.SelectionKey) }) {
		return ruleError("Select an instance before enabling the Global rule")
	}
	return nil
}

func (s *Service) sourceOfSelectionCopy(ctx context.Context, selection models.InstanceSelection) (*models.Automation, error) {
	if !slices.ContainsFunc(selection.Instances, func(ref models.InstanceReference) bool { return ref.Missing }) {
		return nil, nil
	}
	rules, err := s.ruleStore.List(ctx, models.GlobalRuleOwner())
	if err != nil {
		return nil, err
	}
	for _, source := range rules {
		original := source.InstanceSelection
		if original.Mode == selection.Mode && slices.EqualFunc(original.Instances, selection.Instances, func(a, b models.InstanceReference) bool {
			return a.Key == b.Key && a.Missing == b.Missing
		}) {
			return source, nil
		}
	}
	return nil, nil
}

func instanceNames(instances []*models.Instance) map[string]string {
	names := make(map[string]string, len(instances))
	for _, instance := range instances {
		names[instance.SelectionKey] = instance.Name
	}
	return names
}
