// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"
	"errors"
	"slices"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
)

type InstanceRunStatus string

const (
	InstanceExcluded InstanceRunStatus = "excluded"
	InstanceRan      InstanceRunStatus = "ran"
	InstanceBusy     InstanceRunStatus = "busy"
	InstanceFailed   InstanceRunStatus = "failed"
)

type InstanceRun struct {
	InstanceID   int                          `json:"instanceId"`
	InstanceName string                       `json:"instanceName"`
	Status       InstanceRunStatus            `json:"status"`
	Reason       string                       `json:"reason,omitempty"`
	Activities   []*models.AutomationActivity `json:"activities,omitempty"`
}

func (s *Service) ApplyGlobalRuleNow(ctx context.Context, rule *models.Automation) ([]InstanceRun, error) {
	instances, err := s.instanceStore.List(ctx)
	if err != nil {
		return nil, err
	}
	conditions := instanceConditions(rule)
	var blocked error
	if len(conditions) != 0 {
		if !s.cfg.InstanceSelection {
			blocked = ErrInstanceExcluded
		} else if blocked = validateInstanceConditions(rule, conditions); blocked == nil {
			blocked = missingConditionInstance(conditions, instanceNames(instances))
		}
	}
	runs := make([]InstanceRun, 0, len(instances))
	for _, instance := range instances {
		if instance.IsActive {
			runs = append(runs, s.runGlobalRuleOn(ctx, instance, rule, blocked))
		}
	}
	return runs, nil
}

func (s *Service) runGlobalRuleOn(ctx context.Context, instance *models.Instance, rule *models.Automation, blocked error) InstanceRun {
	run := InstanceRun{InstanceID: instance.ID, InstanceName: instance.Name, Status: InstanceRan}
	if !s.selects(rule, instance) || errors.Is(blocked, ErrInstanceExcluded) {
		run.Status = InstanceExcluded
		return run
	}
	if blocked != nil {
		run.Status = InstanceFailed
		run.Reason = blocked.Error()
		return run
	}
	var err error
	run.Activities, err = s.applySelectedRule(ctx, instance.ID, rule)
	switch {
	case errors.Is(err, ErrRunInProgress):
		run.Status = InstanceBusy
		run.Reason = "A run is in progress on this instance. Try again in a moment."
	case err != nil:
		log.Warn().Err(err).Int("instanceID", instance.ID).Int("ruleID", rule.ID).Msg("automations: Run now of a Global rule failed on an instance")
		run.Status = InstanceFailed
		run.Reason = err.Error()
	case slices.ContainsFunc(run.Activities, func(line *models.AutomationActivity) bool { return line.Outcome == models.ActivityOutcomeFailed }):
		run.Status = InstanceFailed
		run.Reason = "An action failed on this instance. Its activity lines say which."
	}
	return run
}

func labelGlobal(rule *models.Automation, lines []*models.AutomationActivity) {
	if !rule.Owner.Global() {
		return
	}
	for _, line := range lines {
		line.RuleGlobal = line.RuleID != nil
	}
}
