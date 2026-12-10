// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"
	"maps"
	"slices"
	"strconv"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/scheduleddelete"
)

const (
	scheduledDeleteRuleName = "Scheduled delete"
	scheduledDoneTimeout    = 10 * time.Second
)

type scheduledDeletes interface {
	List(instanceID int) []scheduleddelete.Schedule
	Lookup(instanceID int, hash string) (scheduleddelete.Schedule, bool)
	MarkBlocksOwed(ctx context.Context, instanceID int, torrents []scheduleddelete.Deletion) error
	Deleted(ctx context.Context, instanceID int, torrents []scheduleddelete.Torrent)
	Owed(instanceID int) []scheduleddelete.Torrent
}

func (s *Service) SetScheduledDeletes(module scheduledDeletes) {
	s.scheduledDeletes = module
}

type scheduledRules struct {
	rules     []*models.Automation
	schedules map[int]map[string]scheduleddelete.Schedule
}

func isScheduledRule(rule *models.Automation) bool {
	return rule.ID < 0
}

func (s *Service) scheduledRules(instanceID int) scheduledRules {
	if s.scheduledDeletes == nil {
		return scheduledRules{}
	}
	schedules := s.scheduledDeletes.List(instanceID)
	if len(schedules) == 0 {
		return scheduledRules{}
	}
	built := scheduledRules{schedules: make(map[int]map[string]scheduleddelete.Schedule)}
	byTerms := make(map[scheduleddelete.Terms]*models.Automation)
	for _, schedule := range schedules {
		rule := byTerms[schedule.Terms]
		if rule == nil {
			rule = scheduledDeleteRule(instanceID, s.scheduledRuleID(schedule.Terms), schedule.Terms)
			byTerms[schedule.Terms] = rule
			built.rules = append(built.rules, rule)
			built.schedules[rule.ID] = make(map[string]scheduleddelete.Schedule)
		}
		built.schedules[rule.ID][schedule.Hash] = schedule
	}
	return built
}

func (s *Service) scheduledRuleID(terms scheduleddelete.Terms) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.scheduledRuleIDs == nil {
		s.scheduledRuleIDs = make(map[scheduleddelete.Terms]int)
	}
	id, ok := s.scheduledRuleIDs[terms]
	if !ok {
		id = -len(s.scheduledRuleIDs) - 1
		s.scheduledRuleIDs[terms] = id
	}
	return id
}

func scheduledDeleteRule(instanceID, id int, terms scheduleddelete.Terms) *models.Automation {
	reached := &models.RuleCondition{Operator: models.OperatorOr}
	if seconds, ok := terms.SeedingTimeSeconds(); ok {
		reached.Conditions = append(reached.Conditions, &models.RuleCondition{
			Field: models.FieldSeedingTime, Operator: models.OperatorGreaterThanOrEqual, Value: strconv.FormatInt(seconds, 10),
		})
	}
	if ratio, ok := terms.Ratio(); ok {
		reached.Conditions = append(reached.Conditions, &models.RuleCondition{
			Field: models.FieldRatio, Operator: models.OperatorGreaterThanOrEqual, Value: strconv.FormatFloat(ratio, 'f', -1, 64),
		})
	}
	mode := DeleteModeKeepFiles
	if terms.DeleteFiles() {
		mode = DeleteModeWithFiles
	}
	return &models.Automation{
		ID:             id,
		Owner:          models.InstanceRuleOwner(instanceID),
		Name:           scheduledDeleteRuleName,
		TrackerPattern: "*",
		Enabled:        true,
		Notify:         true,
		Conditions: &models.ActionConditions{Delete: &models.DeleteAction{
			Enabled: true,
			Mode:    mode,
			Condition: &models.RuleCondition{Operator: models.OperatorAnd, Conditions: []*models.RuleCondition{
				{Field: models.FieldProgress, Operator: models.OperatorGreaterThanOrEqual, Value: "100"},
				reached,
			}},
		}},
	}
}

func (s *Service) lockScheduled(ctx context.Context, instanceID int, scheduled scheduledRules, ruleID int, actor qbittorrent.Actor, hashes []string, deletion func(hash string) (scheduleddelete.Deletion, bool)) (qbittorrent.Actor, []string, func(), error) {
	if _, ok := scheduled.schedules[ruleID]; !ok {
		return actor, hashes, func() {}, nil
	}
	locked, release, err := s.syncManager.LockWrites(ctx, []int{instanceID}, actor)
	if err != nil {
		return actor, hashes, nil, err
	}
	hashes = s.stillScheduled(instanceID, scheduled, ruleID, hashes)
	deletions := make([]scheduleddelete.Deletion, 0, len(hashes))
	for _, hash := range hashes {
		if started, ok := deletion(hash); ok {
			deletions = append(deletions, started)
		}
	}
	if err := s.scheduledDeletes.MarkBlocksOwed(ctx, instanceID, deletions); err != nil {
		release()
		return actor, hashes, nil, err
	}
	return locked, hashes, release, nil
}

func (s *Service) settleOwedBlocks(ctx context.Context, instanceID int, torrents []*qbt.Torrent) {
	owed := s.scheduledDeletes.Owed(instanceID)
	if len(owed) == 0 || len(torrents) == 0 {
		return
	}
	gone := make(map[string]scheduleddelete.Torrent, len(owed))
	for _, torrent := range owed {
		gone[torrent.Hash] = torrent
	}
	for _, torrent := range torrents {
		if owedTorrent, ok := gone[torrent.Hash]; ok && owedTorrent.AddedOn == torrent.AddedOn {
			delete(gone, torrent.Hash)
		}
	}
	if len(gone) > 0 {
		s.scheduledDeletes.Deleted(ctx, instanceID, slices.Collect(maps.Values(gone)))
	}
}

func (s *Service) stillScheduled(instanceID int, scheduled scheduledRules, ruleID int, hashes []string) []string {
	planned, ok := scheduled.schedules[ruleID]
	if !ok {
		return hashes
	}
	return slices.DeleteFunc(slices.Clone(hashes), func(hash string) bool {
		current, ok := s.scheduledDeletes.Lookup(instanceID, hash)
		return !ok || current.Torrent != planned[hash].Torrent || current.Terms != planned[hash].Terms
	})
}

func (r scheduledRules) deletion(ruleID int, torrent *qbt.Torrent, tracker string) (scheduleddelete.Deletion, bool) {
	schedule, ok := r.scheduleOf(ruleID, torrent)
	return scheduleddelete.Deletion{Torrent: schedule.Torrent, Name: torrent.Name, Tracker: tracker}, ok
}

func (r scheduledRules) scheduleOf(ruleID int, torrent *qbt.Torrent) (scheduleddelete.Schedule, bool) {
	schedule, ok := r.schedules[ruleID][torrent.Hash]
	return schedule, ok && schedule.AddedOn == torrent.AddedOn
}
