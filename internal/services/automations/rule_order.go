// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"cmp"
	"context"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
)

func (s *Service) rulesOfInstance(ctx context.Context, instance *models.Instance) ([]*models.Automation, error) {
	rules, err := s.ruleStore.List(ctx, models.InstanceRuleOwner(instance.ID))
	if err != nil {
		return rules, err
	}
	global, err := s.ruleStore.List(ctx, models.GlobalRuleOwner())
	if err != nil {
		return nil, err
	}
	global, err = s.selectedRules(ctx, instance, global)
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
	var scheduled, instance, global []*models.Automation
	for _, rule := range rules {
		switch {
		case isScheduledRule(rule):
			scheduled = append(scheduled, rule)
		case rule.Owner.Global():
			global = append(global, rule)
		default:
			instance = append(instance, rule)
		}
	}
	order := runOrder{
		lastWins:  slices.Concat(global, instance, scheduled),
		firstWins: slices.Concat(scheduled, instance, global),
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
	if rule == nil || rule.Owner.Global() {
		return
	}
	s.moveHeld = true
	if !s.moveGlobal {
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

func (s *torrentDesiredState) yieldPauseResumeTo(rule *models.Automation) {
	if !s.pauseResumeGlobal || rule.Owner.Global() {
		return
	}
	s.shouldPause = false
	s.shouldResume = false
	s.pauseRule = ruleRef{}
	s.resumeRule = ruleRef{}
	s.pauseResumeGlobal = false
}

func (m *moveExpansion) held(hash string) bool {
	state := m.in.states[hash]
	return state != nil && state.moveHeld
}

func (m *moveExpansion) instanceHolds(hashes []string) bool {
	return slices.ContainsFunc(hashes, m.held)
}

func (m *moveExpansion) instanceHoldsCrossSeed(hash string) bool {
	return slices.ContainsFunc(m.in.crossSeeds.members(hash), func(t *qbt.Torrent) bool { return m.held(t.Hash) })
}

func (o runOrder) instanceBeatsGlobal(ruleID, otherID int) bool {
	rule, other := o.byID[ruleID], o.byID[otherID]
	return rule != nil && other != nil && !rule.Owner.Global() && other.Owner.Global()
}

func (s *torrentDesiredState) decideTag(tag string, rule *models.Automation) {
	s.tagRuleByTag[tag] = ruleRef{id: rule.ID, name: rule.Name}
	if !rule.Owner.Global() {
		delete(s.tagGlobal, tag)
		return
	}
	if s.tagGlobal == nil {
		s.tagGlobal = make(map[string]struct{})
	}
	s.tagGlobal[tag] = struct{}{}
}

func (s *torrentDesiredState) mayDecideTag(tag string, rule *models.Automation) bool {
	_, decided := s.tagRuleByTag[tag]
	_, global := s.tagGlobal[tag]
	return !decided || global && !rule.Owner.Global()
}

func applyInstanceCategoryToCrossSeeds(in runPlanInput) {
	var sources []string
	for hash, state := range in.states {
		rule := in.rules.byID[state.categoryRuleID]
		if state.category == nil || rule == nil || rule.Owner.Global() || !state.categoryIncludeCrossSeeds || state.categoryGroupID != "" || in.deletions.isClaimed(hash) {
			continue
		}
		if _, deleting := in.deletions.byHash[hash]; !deleting {
			sources = append(sources, hash)
		}
	}
	slices.SortFunc(sources, func(a, b string) int {
		return cmp.Or(cmp.Compare(in.rules.pos[in.states[a].categoryRuleID], in.rules.pos[in.states[b].categoryRuleID]), strings.Compare(a, b))
	})
	copied := make(map[string]struct{})
	for _, hash := range sources {
		state := in.states[hash]
		for _, member := range in.crossSeeds.members(hash) {
			other := in.states[member.Hash]
			if other == nil || other.category == nil || *other.category == *state.category {
				continue
			}
			if _, wasCopied := copied[member.Hash]; wasCopied || in.rules.instanceBeatsGlobal(state.categoryRuleID, other.categoryRuleID) {
				other.category = state.category
				other.categoryRuleID = state.categoryRuleID
				other.categoryRule = state.categoryRule
				other.categoryIncludeCrossSeeds = false
				other.categoryGroupID = ""
				copied[member.Hash] = struct{}{}
			}
		}
	}
}
