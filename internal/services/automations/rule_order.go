// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"
	"slices"

	"github.com/autobrr/qui/internal/models"
)

func (s *Service) rulesOfInstance(ctx context.Context, instanceID int) ([]*models.Automation, error) {
	rules, err := s.ruleStore.List(ctx, models.InstanceRuleOwner(instanceID))
	if err != nil || !s.cfg.GlobalRules {
		return rules, err
	}
	global, err := s.ruleStore.List(ctx, models.GlobalRuleOwner())
	if err != nil {
		return nil, err
	}
	return slices.Concat(rules, global), nil
}

type runOrder struct {
	lastWins  []*models.Automation
	firstWins []*models.Automation
	byID      map[int]*models.Automation
	pos       map[int]int
}

func orderRun(rules []*models.Automation) runOrder {
	var instance, global []*models.Automation
	for _, rule := range rules {
		if rule.Owner.Global() {
			global = append(global, rule)
		} else {
			instance = append(instance, rule)
		}
	}
	order := runOrder{
		lastWins:  slices.Concat(global, instance),
		firstWins: slices.Concat(instance, global),
		byID:      make(map[int]*models.Automation, len(rules)),
		pos:       make(map[int]int, len(rules)),
	}
	for i, rule := range order.lastWins {
		order.byID[rule.ID] = rule
		order.pos[rule.ID] = i
	}
	return order
}

func (s *torrentDesiredState) moveTakenFrom(rule *models.Automation) bool {
	return s.shouldMove && (!s.moveGlobal || rule.Owner.Global())
}

func (s *torrentDesiredState) holdMoveFor(rule *models.Automation) {
	if !s.moveGlobal || rule == nil || rule.Owner.Global() {
		return
	}
	s.shouldMove = false
	s.movePath = ""
	s.moveGroupID = ""
	s.moveAtomic = ""
	s.moveBlockIfCrossSeed = false
	s.moveCondition = nil
	s.moveRuleID = 0
	s.moveRuleName = ""
	s.moveRule = ruleRef{}
	s.moveGlobal = false
}
