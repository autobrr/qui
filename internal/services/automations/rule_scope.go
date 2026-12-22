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

type domainPair struct {
	first  string
	second string
}

type patternMatchCache struct {
	include []string
	exclude []string
	results []uint8
}

func newPatternMatchCache(pattern string) *patternMatchCache {
	include, exclude := trackerPatternTokens(pattern)
	return &patternMatchCache{
		include: include,
		exclude: exclude,
	}
}

func (c *patternMatchCache) match(id int, domains []string) bool {
	if id < len(c.results) {
		if state := c.results[id]; state != 0 {
			return state == 2
		}
	} else {
		grown := make([]uint8, max(id+1, len(c.results)*2))
		copy(grown, c.results)
		c.results = grown
	}
	matched := matchesTrackerTokens(c.include, c.exclude, domains)
	if matched {
		c.results[id] = 2
	} else {
		c.results[id] = 1
	}
	return matched
}

type ruleScope struct {
	evalCtx   *EvalContext
	skipped   map[string]struct{}
	trackers  qbittorrent.TrackerLookup
	noValue   map[int][]noValueTest
	scheduled scheduledRules

	domainByURL map[string]string
	domainSets  [][]string
	singleID    map[string]int
	pairID      map[domainPair]int
	multiID     map[string]int
	multiByHash map[string]int
	matches     map[string]*patternMatchCache

	lastHash    string
	lastTracker string
	lastID      int
	lastValid   bool

	lastPattern      string
	lastPatternCache *patternMatchCache

	globalMove bool
}

func newRuleScope(rules []*models.Automation, skipped map[string]struct{}, trackers qbittorrent.TrackerLookup) *ruleScope {
	r := &ruleScope{
		skipped:     skipped,
		trackers:    trackers,
		noValue:     make(map[int][]noValueTest),
		domainByURL: make(map[string]string),
		domainSets:  [][]string{{}},
		singleID:    make(map[string]int),
		matches:     make(map[string]*patternMatchCache),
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
	if len(r.skipped) > 0 {
		if _, skipped := r.skipped[torrent.Hash]; skipped {
			return scopeSkipWindow
		}
	}
	if isScheduledRule(rule) {
		if _, ok := r.scheduled.scheduleOf(rule.ID, torrent); !ok {
			return scopeNotScheduled
		}
	}
	if !r.matchesPattern(rule.TrackerPattern, torrent) {
		return scopeOtherTracker
	}
	if len(r.noValue) > 0 {
		for _, noValue := range r.noValue[rule.ID] {
			if noValue(fieldsOf(torrent), r.evalCtx) {
				return scopeNoValue
			}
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
		member := fieldsOf(torrentByHash[hash])
		return slices.ContainsFunc(tests, func(noValue noValueTest) bool { return noValue(member, r.evalCtx) })
	})
}

func (r *ruleScope) trackerDomains(torrent *qbt.Torrent) []string {
	return r.domainSets[r.domainID(torrent)]
}

func (r *ruleScope) tracker(torrent *qbt.Torrent) string {
	if domains := r.trackerDomains(torrent); len(domains) > 0 {
		return domains[0]
	}
	return ""
}

func (r *ruleScope) domainID(torrent *qbt.Torrent) int {
	if r.lastValid && torrent.Hash == r.lastHash && torrent.Tracker == r.lastTracker {
		return r.lastID
	}
	id := r.resolveDomainID(torrent)
	r.lastHash = torrent.Hash
	r.lastTracker = torrent.Tracker
	r.lastID = id
	r.lastValid = true
	return id
}

func (r *ruleScope) domainForURL(rawURL string) string {
	if rawURL == "" {
		return ""
	}
	if domain, ok := r.domainByURL[rawURL]; ok {
		return domain
	}
	domain := qbittorrent.ExtractDomainFromURL(rawURL)
	if domain == "Unknown" {
		domain = ""
	}
	r.domainByURL[rawURL] = domain
	return domain
}

func (r *ruleScope) resolveDomainID(torrent *qbt.Torrent) int {
	if id, ok := r.multiByHash[torrent.Hash]; ok {
		return id
	}
	var d0, d1 string
	var extra []string
	if torrent.Tracker != "" {
		d0 = r.domainForURL(torrent.Tracker)
	}
	if len(r.trackers) > 0 {
		trackers := r.trackers[torrent.Hash]
		for _, tr := range trackers {
			if tr.Url == "" || tr.Url == torrent.Tracker {
				continue
			}
			d := r.domainForURL(tr.Url)
			if d == "" || d == d0 || d == d1 {
				continue
			}
			switch {
			case d0 == "":
				d0 = d
			case d1 == "":
				d1 = d
			case extra == nil:
				extra = append(make([]string, 0, len(trackers)+1), d0, d1, d)
			default:
				extra = append(extra, d)
			}
		}
	}
	if d0 == "" && torrent.Tracker != "" {
		d0 = sanitizeTrackerHost(torrent.Tracker)
	}
	if d0 == "" {
		return 0
	}
	if d1 == "" {
		return r.internSingleDomain(d0)
	}
	if extra == nil {
		if d1 < d0 {
			d0, d1 = d1, d0
		}
		return r.internPairDomain(d0, d1)
	}
	slices.Sort(extra)
	id := r.internMultiDomains(slices.Compact(extra))
	if r.multiByHash == nil {
		r.multiByHash = make(map[string]int)
	}
	r.multiByHash[torrent.Hash] = id
	return id
}

func (r *ruleScope) internSingleDomain(d0 string) int {
	if id, ok := r.singleID[d0]; ok {
		return id
	}
	id := len(r.domainSets)
	r.domainSets = append(r.domainSets, slices.Clip([]string{d0}))
	r.singleID[d0] = id
	return id
}

func (r *ruleScope) internPairDomain(d0, d1 string) int {
	key := domainPair{first: d0, second: d1}
	if r.pairID == nil {
		r.pairID = make(map[domainPair]int)
	} else if id, ok := r.pairID[key]; ok {
		return id
	}
	id := len(r.domainSets)
	r.domainSets = append(r.domainSets, slices.Clip([]string{d0, d1}))
	r.pairID[key] = id
	return id
}

func (r *ruleScope) internMultiDomains(domains []string) int {
	key := strings.Join(domains, "\x00")
	if r.multiID == nil {
		r.multiID = make(map[string]int)
	} else if id, ok := r.multiID[key]; ok {
		return id
	}
	id := len(r.domainSets)
	r.domainSets = append(r.domainSets, slices.Clip(domains))
	r.multiID[key] = id
	return id
}

func (r *ruleScope) matchesPattern(pattern string, torrent *qbt.Torrent) bool {
	if pattern == "*" {
		return true
	}
	if pattern == "" {
		return false
	}
	pc := r.lastPatternCache
	if pc == nil || r.lastPattern != pattern {
		pc = r.matches[pattern]
		if pc == nil {
			pc = newPatternMatchCache(pattern)
			r.matches[pattern] = pc
		}
		r.lastPattern = pattern
		r.lastPatternCache = pc
	}
	id := r.domainID(torrent)
	return pc.match(id, r.domainSets[id])
}

func matchesTrackerTokens(include, exclude, domains []string) bool {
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
