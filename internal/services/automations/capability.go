// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"
	"slices"
	"time"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

const (
	requiresAllowanceAccess = "local filesystem access, or SSH access with a shell"
	requiresSSHOnWindows    = "SSH access, because qui runs on Windows"
	requiresFreeSpaceAtPath = "qBittorrent 5.3+"
	requiresReadableSource  = "a free space folder that qui can read on this instance"
)

type InstanceSkip struct {
	Excluded     bool   `json:"excluded,omitzero"`
	InstanceID   int    `json:"instanceId"`
	InstanceName string `json:"instanceName"`
	RuleSkip
}

var fileFields = fieldsWhere(func(spec FieldSpec) bool {
	return spec.Requires == RequiresLocalAccess || spec.Requires == RequiresFilesystemAccess
})

func meets(capabilities models.FilesystemCapabilities, requires Requirement) bool {
	if requires == RequiresLocalAccess {
		return capabilities.TrustedIdentity
	}
	return capabilities.Read
}

func ruleSkipOn(rule *models.Automation, instance *models.Instance, supports func(qbittorrent.Capability) bool) (RuleSkip, bool) {
	if skip, ok := ruleSkipOf(rule, supports); ok || !rule.Owner.Global() {
		return skip, ok
	}
	if source := rule.FreeSpaceSource; source != nil && source.Type == models.FreeSpaceSourceQbitPath && ruleUsesCondition(rule, FieldFreeSpace) && !supports(qbittorrent.CapFreeSpaceAtPath) {
		return RuleSkip{Field: string(FieldFreeSpace), Requires: requiresFreeSpaceAtPath}, true
	}
	return accessSkipOf(rule, instance)
}

func accessSkipOf(rule *models.Automation, instance *models.Instance) (RuleSkip, bool) {
	var capabilities models.FilesystemCapabilities
	if instance != nil {
		capabilities = models.FilesystemCapabilitiesOf(instance)
	}
	for _, field := range fileFields {
		requires := ConditionFields[field].Requires
		if !meets(capabilities, requires) && ruleUsesCondition(rule, field) {
			return RuleSkip{Field: string(field), Requires: requires.Label}, true
		}
	}
	if del := rule.Conditions.Delete; del != nil && del.Enabled && del.IncludeHardlinks && !capabilities.TrustedIdentity {
		return RuleSkip{Field: "includeHardlinks", Requires: RequiresLocalAccess.Label}, true
	}
	if !ruleUsesCondition(rule, FieldFreeSpace) || validateRuleFreeSpaceSource(rule, instance) == nil {
		return RuleSkip{}, false
	}
	requires := RequiresFilesystemAccess.Label
	switch {
	case windowsLocalPathSource(instance):
		requires = requiresSSHOnWindows
	case rule.FreeSpaceSource.Type == models.FreeSpaceSourceAllowance:
		requires = requiresAllowanceAccess
	}
	return RuleSkip{Field: string(FieldFreeSpace), Requires: requires}, true
}

func (s *Service) ruleSkipOnInstance(ctx context.Context, instanceID int, rule *models.Automation) (RuleSkip, bool) {
	var instance *models.Instance
	if rule.Owner.Global() {
		instance = s.instanceOf(ctx, instanceID)
	}
	return ruleSkipOn(rule, instance, s.instanceSupports(ctx, instanceID))
}

func (s *Service) instanceOf(ctx context.Context, instanceID int) *models.Instance {
	instance, err := s.instanceStore.Get(ctx, instanceID)
	if err != nil {
		log.Debug().Err(err).Int("instanceID", instanceID).Msg("automations: could not read the instance to check what a Global rule needs")
		return nil
	}
	return instance
}

func (s *Service) knownSupports(ctx context.Context, instanceID int) func(qbittorrent.Capability) bool {
	client, err := s.syncManager.GetClientOffline(ctx, instanceID)
	if err != nil || !client.VersionKnown() {
		return func(qbittorrent.Capability) bool { return true }
	}
	return client.Supports
}

type TagRemovalRisk struct {
	InstanceID   int    `json:"instanceId"`
	InstanceName string `json:"instanceName"`
}

func (s *Service) WhereRulesCannotRun(ctx context.Context, rules []*models.Automation) ([][]InstanceSkip, error) {
	return s.checkRules(ctx, rules, nil)
}

func (s *Service) CheckGlobalRule(ctx context.Context, rule *models.Automation) ([]InstanceSkip, []TagRemovalRisk, error) {
	var risks []TagRemovalRisk
	skips, err := s.checkRules(ctx, []*models.Automation{rule}, &risks)
	if err != nil {
		return nil, nil, err
	}
	return skips[0], risks, nil
}

func (s *Service) resolveRuleInstances(rules []*models.Automation, instances []*models.Instance) map[int]string {
	blocked := make(map[int]string)
	var names map[string]string
	for i, rule := range rules {
		conditions := instanceConditions(rule)
		if !rule.InstanceSelection.Restricted() && len(conditions) == 0 {
			continue
		}
		if !s.cfg.InstanceSelection {
			if len(conditions) > 0 {
				blocked[i] = "Instance conditions are off"
			}
			continue
		}
		if names == nil {
			names = instanceNames(instances)
		}
		refreshReferences(rule.InstanceSelection.Instances, names)
		for _, c := range conditions {
			refreshReferences(c.Instances, names)
		}
		if err := missingConditionInstance(conditions, names); err != nil {
			blocked[i] = err.Error()
		}
	}
	return blocked
}

func (s *Service) checkRules(ctx context.Context, rules []*models.Automation, risks *[]TagRemovalRisk) ([][]InstanceSkip, error) {
	instances, err := s.instanceStore.List(ctx)
	if err != nil {
		return nil, err
	}
	blocked := s.resolveRuleInstances(rules, instances)
	skips := make([][]InstanceSkip, len(rules))
	for _, instance := range instances {
		if !instance.IsActive {
			continue
		}
		var supports func(qbittorrent.Capability) bool
		for i, rule := range rules {
			if !s.selects(rule, instance) {
				skips[i] = append(skips[i], InstanceSkip{InstanceID: instance.ID, InstanceName: instance.Name, Excluded: true})
				continue
			}
			if reason := blocked[i]; reason != "" {
				skips[i] = append(skips[i], InstanceSkip{InstanceID: instance.ID, InstanceName: instance.Name, Field: string(models.FieldInstance), Requires: reason})
				continue
			}
			if supports == nil {
				supports = s.knownSupports(ctx, instance.ID)
			}
			if skip, ok := ruleSkipOn(rule, instance, supports); ok {
				skips[i] = append(skips[i], InstanceSkip{InstanceID: instance.ID, InstanceName: instance.Name, RuleSkip: skip})
			} else if risks != nil && fullTagCannotMatch(rule, instance.SelectionKey) {
				*risks = append(*risks, TagRemovalRisk{InstanceID: instance.ID, InstanceName: instance.Name})
			}
		}
	}
	return skips, nil
}

func (s *Service) leaveOutUnread(instanceID int, rules []*models.Automation, unread []skippedRule, now time.Time) []*models.Automation {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, skip := range unread {
		s.lastRuleRun[ruleKey{instanceID, skip.rule.id}] = now
	}
	return slices.DeleteFunc(slices.Clone(rules), func(rule *models.Automation) bool {
		return slices.ContainsFunc(unread, func(skip skippedRule) bool { return skip.rule.id == rule.ID })
	})
}
