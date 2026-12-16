// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"maps"
	"path"
	"slices"
	"strings"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

type scopeAnswer uint8

const (
	scopeIn scopeAnswer = iota
	scopeOtherTracker
	scopeSkipWindow
	scopeNoValue
	scopeNotScheduled
)

type ruleScope struct {
	evalCtx   *EvalContext
	skipped   map[string]struct{}
	trackers  qbittorrent.TrackerLookup
	noValue   map[int][]noValueTest
	keyByHash map[string]string
	domains   map[string][]string
	matches   map[string]map[string]bool
	scheduled scheduledRules

	globalMove bool
}

func newRuleScope(rules []*models.Automation, skipped map[string]struct{}, trackers qbittorrent.TrackerLookup) *ruleScope {
	r := &ruleScope{
		skipped:   skipped,
		trackers:  trackers,
		noValue:   make(map[int][]noValueTest),
		keyByHash: make(map[string]string),
		domains:   make(map[string][]string),
		matches:   make(map[string]map[string]bool),
	}
	for _, rule := range rules {
		if rule.Owner.Global() && rule.Conditions != nil && rule.Conditions.Move != nil && rule.Conditions.Move.Enabled {
			r.globalMove = true
		}
		for _, field := range noValueFields {
			if ruleUsesCondition(rule, field.field) {
				r.noValue[rule.ID] = append(r.noValue[rule.ID], field.noValue)
			}
		}
	}
	return r
}

func (r *ruleScope) answer(rule *models.Automation, torrent *qbt.Torrent) scopeAnswer {
	if _, skipped := r.skipped[torrent.Hash]; skipped {
		return scopeSkipWindow
	}
	if isScheduledRule(rule) {
		if _, ok := r.scheduled.scheduleOf(rule.ID, torrent); !ok {
			return scopeNotScheduled
		}
	}
	if !r.matchesPattern(rule.TrackerPattern, torrent) {
		return scopeOtherTracker
	}
	for _, noValue := range r.noValue[rule.ID] {
		if noValue(*torrent, r.evalCtx) {
			return scopeNoValue
		}
	}
	return scopeIn
}

func (r *ruleScope) groupDropsMember(rule *models.Automation, members []string, torrentByHash map[string]*qbt.Torrent) bool {
	tests := r.noValue[rule.ID]
	if len(tests) == 0 {
		return false
	}
	return slices.ContainsFunc(members, func(hash string) bool {
		member := *torrentByHash[hash]
		return slices.ContainsFunc(tests, func(noValue noValueTest) bool { return noValue(member, r.evalCtx) })
	})
}

func (r *ruleScope) trackerDomains(torrent *qbt.Torrent) []string {
	return r.domains[r.domainKey(torrent)]
}

func (r *ruleScope) tracker(torrent *qbt.Torrent) string {
	if domains := r.trackerDomains(torrent); len(domains) > 0 {
		return domains[0]
	}
	return ""
}

func (r *ruleScope) domainKey(torrent *qbt.Torrent) string {
	key, ok := r.keyByHash[torrent.Hash]
	if !ok {
		domains := collectTrackerDomains(torrent, r.trackers.Trackers(torrent.Hash))
		key = strings.Join(domains, ",")
		r.keyByHash[torrent.Hash] = key
		r.domains[key] = domains
	}
	return key
}

func (r *ruleScope) matchesPattern(pattern string, torrent *qbt.Torrent) bool {
	if pattern == "*" {
		return true
	}
	key := r.domainKey(torrent)
	byKey := r.matches[pattern]
	if byKey == nil {
		byKey = make(map[string]bool)
		r.matches[pattern] = byKey
	}
	matched, ok := byKey[key]
	if !ok {
		matched = matchesTracker(pattern, r.domains[key])
		byKey[key] = matched
	}
	return matched
}

func matchesTracker(pattern string, domains []string) bool {
	if pattern == "*" {
		return true
	}
	if pattern == "" {
		return false
	}
	include, exclude := trackerPatternTokens(pattern)
	matches := func(token string) bool { return tokenMatchesDomain(token, domains) }
	if slices.ContainsFunc(exclude, matches) {
		return false
	}
	if len(include) == 0 {
		return len(exclude) > 0
	}
	return slices.ContainsFunc(include, matches)
}

func trackerPatternTokens(pattern string) (include, exclude []string) {
	for token := range strings.FieldsFuncSeq(pattern, func(r rune) bool { return r == ',' || r == ';' || r == '|' }) {
		normalized := normalizeLowerTrim(token)
		if normalized == "" {
			continue
		}
		after, negated := strings.CutPrefix(normalized, "!")
		if !negated {
			include = append(include, normalized)
			continue
		}
		if excluded := normalizeLowerTrim(after); excluded != "" {
			exclude = append(exclude, excluded)
		}
	}
	return include, exclude
}

func tokenMatchesDomain(token string, domains []string) bool {
	isGlob := strings.ContainsAny(token, "*?")
	for _, domain := range domains {
		d := normalizeLower(domain)
		if isGlob {
			ok, err := path.Match(token, d)
			if err != nil {
				log.Error().Err(err).Str("pattern", token).Msg("automations: invalid glob pattern")
				continue
			}
			if ok {
				return true
			}
			continue
		}
		if d == token || (strings.HasPrefix(token, ".") && strings.HasSuffix(d, token)) {
			return true
		}
	}
	return false
}

func collectTrackerDomains(t *qbt.Torrent, trackers []qbt.TorrentTracker) []string {
	domainSet := make(map[string]struct{})

	if t.Tracker != "" {
		if domain := qbittorrent.ExtractDomainFromURL(t.Tracker); domain != "" && domain != "Unknown" {
			domainSet[domain] = struct{}{}
		}
	}

	for _, tr := range trackers {
		if tr.Url == "" {
			continue
		}
		if domain := qbittorrent.ExtractDomainFromURL(tr.Url); domain != "" && domain != "Unknown" {
			domainSet[domain] = struct{}{}
		}
	}

	if len(domainSet) == 0 && t.Tracker != "" {
		if domain := sanitizeTrackerHost(t.Tracker); domain != "" {
			domainSet[domain] = struct{}{}
		}
	}

	domains := make([]string, 0, len(domainSet))
	for d := range domainSet {
		domains = append(domains, d)
	}
	slices.Sort(domains)
	return domains
}

func (s *Service) skipWindow(instanceID int, now time.Time) map[string]struct{} {
	s.mu.RLock()
	defer s.mu.RUnlock()
	skipped := make(map[string]struct{})
	for hash, stamp := range s.lastApplied[instanceID] {
		if now.Sub(stamp) < s.cfg.SkipWithin {
			skipped[hash] = struct{}{}
		}
	}
	return skipped
}

func (s *Service) startSkipWindow(instanceID int, hashes []string, now time.Time) {
	if len(hashes) == 0 {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.lastApplied == nil {
		s.lastApplied = make(map[int]map[string]time.Time)
	}
	stamps := s.lastApplied[instanceID]
	if stamps == nil {
		stamps = make(map[string]time.Time, len(hashes))
		s.lastApplied[instanceID] = stamps
	}
	for _, hash := range hashes {
		stamps[hash] = now
	}
}

func (s *Service) dropOldSkipStamps(cutoff time.Time) {
	for _, stamps := range s.lastApplied {
		maps.DeleteFunc(stamps, func(_ string, stamp time.Time) bool { return stamp.Before(cutoff) })
	}
}
