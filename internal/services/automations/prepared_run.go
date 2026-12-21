// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"
	"fmt"
	"slices"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

type preparedRunKind uint8

const (
	liveRun preparedRunKind = iota
	dryRun
	deletePreview
	planPreview
)

type runOptions struct {
	trackers  qbittorrent.TrackerLookup
	kind      preparedRunKind
	now       time.Time
	force     bool
	scheduled scheduledRules
	view      string
	keep      models.ActionConditions
}

type runPolicy struct {
	preview      bool
	skipOutcome  models.ActivityOutcome
	skipWindow   bool
	scheduled    scheduledRules
	reuseUsage   bool
	eligibleView bool
	stopOnEmpty  bool
	keep         *models.ActionConditions
}

func (o *runOptions) policy() runPolicy {
	switch o.kind {
	case liveRun:
		return runPolicy{skipOutcome: models.ActivityOutcomeSkipped, skipWindow: true, scheduled: o.scheduled, stopOnEmpty: true}
	case dryRun:
		return runPolicy{skipOutcome: models.ActivityOutcomeDryRun, stopOnEmpty: true}
	case deletePreview:
		return runPolicy{preview: true, reuseUsage: true, eligibleView: o.view == "eligible"}
	case planPreview:
		return runPolicy{preview: true, reuseUsage: true, keep: &o.keep}
	}
	panic("unknown automation run kind")
}

type preparedRun struct {
	torrents          []*qbt.Torrent
	claimed           []*qbt.Torrent
	order             runOrder
	skipped           []skippedRule
	activities        []*models.AutomationActivity
	facts             *EvalContext
	crossSeeds        *crossSeedGroups
	scope             *ruleScope
	planRule          *models.Automation
	nothingToDo       bool
	emptyAfterLedgers bool
}

type runParts struct {
	preparedRun
	instance  *models.Instance
	ledgers   map[int]*freeSpaceLedger
	trackers  qbittorrent.TrackerLookup
	window    map[string]struct{}
	scheduled scheduledRules
}

func (s *Service) openInstanceRun(ctx context.Context, instanceID int, rules []*models.Automation, options runOptions) (*preparedRun, error) {
	if options.policy().preview {
		rule := prepareRuleForPreview(rules[0], instanceID)
		if !rule.Enabled {
			rule = new(*rule)
			rule.Enabled = true
		}
		rules = []*models.Automation{rule}
	}
	needs := NeedsFor(rules)
	torrents, trackers, err := s.syncManager.TorrentRefsWithTrackers(ctx, instanceID, needs.TrackerURLs || needs.TrackerEntries)
	if err != nil {
		return nil, fmt.Errorf("failed to get torrents: %w", err)
	}
	if len(options.scheduled.rules) > 0 {
		s.settleOwedBlocks(ctx, instanceID, torrents)
	}
	options.trackers = trackers
	return s.openRun(ctx, instanceID, torrents, rules, options)
}

func (s *Service) openRun(ctx context.Context, instanceID int, torrents []*qbt.Torrent, rules []*models.Automation, options runOptions) (*preparedRun, error) {
	parts, err := s.readRun(ctx, instanceID, torrents, rules, &options)
	if err != nil {
		return nil, err
	}
	return assembleRun(parts), nil
}

func (s *Service) readRun(ctx context.Context, instanceID int, torrents []*qbt.Torrent, rules []*models.Automation, options *runOptions) (*runParts, error) {
	policy := options.policy()
	parts := &runParts{scheduled: policy.scheduled}
	parts.torrents, parts.claimed = s.splitClaimed(instanceID, torrents)
	if err := s.selectRunRules(ctx, instanceID, parts, rules, options, policy); err != nil {
		return nil, err
	}
	if parts.nothingToDo {
		return parts, nil
	}

	needs := NeedsFor(parts.order.lastWins)
	if needs.TrackerURLs || needs.TrackerEntries {
		parts.trackers = options.trackers
		if trackerDataMissing(parts.torrents, parts.trackers) {
			log.Debug().Int("instanceID", instanceID).Int("torrents", len(parts.torrents)).
				Msg("automations: no synced tracker URLs, using each torrent's tracker field")
		}
	}
	var err error
	parts.facts, _, err = s.buildEvalContext(ctx, instanceID, parts.instance, parts.torrents, needs, parts.trackers, parts.claimed...)
	if err != nil {
		return nil, err
	}
	if needs.FreeSpace {
		if err := s.readRunLedgers(ctx, instanceID, parts, options, policy); err != nil {
			return nil, err
		}
	}
	rules = parts.order.lastWins
	if !policy.preview {
		s.forgetSkips(instanceID, rules)
	}
	if len(rules) == 0 {
		parts.nothingToDo = true
		parts.emptyAfterLedgers = true
		return parts, nil
	}

	if policy.keep != nil {
		parts.planRule = oneAction(rules[0], *policy.keep)
		rules = []*models.Automation{parts.planRule}
	}
	s.readRunFiles(ctx, instanceID, rules, parts.facts)
	if policy.skipWindow {
		parts.window = s.skipWindow(instanceID, options.now)
	}
	return parts, nil
}

func (s *Service) selectRunRules(ctx context.Context, instanceID int, parts *runParts, rules []*models.Automation, options *runOptions, policy runPolicy) error {
	rules = slices.Clone(rules)

	filter := func(check func(*models.Automation) (RuleSkip, bool)) {
		start := len(parts.skipped)
		rules = slices.DeleteFunc(rules, func(rule *models.Automation) bool {
			skip, ok := check(rule)
			if ok {
				parts.skipped = append(parts.skipped, skippedRule{RuleSkip: skip, rule: ruleRef{id: rule.ID, name: rule.Name}})
			}
			return ok
		})
		if !policy.preview && len(parts.skipped) > start {
			activities := s.recordRuleSkips(ctx, instanceID, parts.skipped[start:], options.force, policy.skipOutcome == models.ActivityOutcomeDryRun)
			parts.activities = append(parts.activities, activities...)
		}
	}
	supports := s.instanceSupports(ctx, instanceID)
	filter(func(rule *models.Automation) (RuleSkip, bool) { return versionSkipOf(rule, supports) })

	empty := policy.stopOnEmpty && len(parts.torrents) == 0
	if len(rules) > 0 && (!empty || slices.ContainsFunc(rules, needsAccessCheck)) {
		instance, err := s.instanceStore.Get(ctx, instanceID)
		if err != nil {
			log.Error().Err(err).Int("instanceID", instanceID).Msg("automations: failed to get instance")
			return err
		}
		parts.instance = instance
		filter(func(rule *models.Automation) (RuleSkip, bool) { return accessSkipOf(rule, instance) })
	}
	parts.order = orderRun(rules)
	parts.nothingToDo = empty || len(rules) == 0
	if !policy.preview {
		s.stampSkippedRules(instanceID, parts.skipped, options.now)
		if parts.nothingToDo {
			s.forgetSkips(instanceID, rules)
		}
	}
	return nil
}

func (s *Service) readRunLedgers(ctx context.Context, instanceID int, parts *runParts, options *runOptions, policy runPolicy) error {
	usage := s.usageUnder
	if policy.reuseUsage {
		usage = s.previewUsageUnder
	}
	rules := parts.order.lastWins
	ledgers, unread, err := s.buildFreeSpaceLedgers(ctx, parts.instance, rules, policy.eligibleView, usage)
	if err != nil {
		return err
	}
	parts.ledgers = ledgers
	if len(unread) == 0 {
		return nil
	}
	parts.skipped = append(parts.skipped, unread...)
	if policy.preview {
		parts.order = runOrder{}
		return nil
	}
	parts.order = orderRun(s.leaveOutUnread(instanceID, rules, unread, options.now))
	parts.activities = append(parts.activities, s.recordRuleSkips(ctx, instanceID, unread, options.force, policy.skipOutcome == models.ActivityOutcomeDryRun)...)
	return nil
}

func (s *Service) readRunFiles(ctx context.Context, instanceID int, rules []*models.Automation, facts *EvalContext) {
	if !rulesNeedCrossSeedFiles(rules) {
		return
	}
	var hardlinks *HardlinkIndex
	if rulesNeedHardlinkSignatureMap(rules) {
		hardlinks = facts.hardlinkIndex
	}
	s.loadCrossSeedFiles(ctx, instanceID, facts.crossSeeds, facts, hardlinks)
}

func assembleRun(parts *runParts) *preparedRun {
	run := &parts.preparedRun
	if run.nothingToDo {
		return run
	}
	rules := run.order.lastWins
	run.crossSeeds = buildCrossSeedGroups(run.torrents, run.facts)
	run.facts.freeSpaceLedgers = parts.ledgers
	run.facts.trackers = parts.trackers
	run.scope = newRuleScope(rules, parts.window, parts.trackers)
	run.scope.evalCtx = run.facts
	run.scope.scheduled = parts.scheduled
	askRuleFacts(rules, run.torrents, run.facts, run.scope)

	return run
}

func oneAction(rule *models.Automation, keep models.ActionConditions) *models.Automation {
	keep.SchemaVersion = rule.Conditions.SchemaVersion
	keep.Grouping = rule.Conditions.Grouping
	only := *rule
	only.Conditions = &keep
	only.Enabled = true
	return &only
}

type enteredRule struct {
	rule  *models.Automation
	facts *EvalContext
}

func (r *preparedRun) enter(rule *models.Automation) enteredRule {
	enterRule(r.facts, rule, r.torrents, r.scope)
	return enteredRule{rule: rule, facts: r.facts}
}

func (r *preparedRun) byHash() map[string]*qbt.Torrent {
	if r.facts.torrentsByHash == nil {
		r.facts.torrentsByHash = make(map[string]*qbt.Torrent, len(r.torrents))
		for _, t := range r.torrents {
			r.facts.torrentsByHash[t.Hash] = t
		}
	}
	return r.facts.torrentsByHash
}
