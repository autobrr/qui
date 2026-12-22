// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func noSkipWindow(rules ...*models.Automation) *ruleScope {
	return newRuleScope(rules, nil, nil)
}

func scopeTestTorrent(hash string, hasMetadata bool, domains ...string) qbt.Torrent {
	torrent := qbt.Torrent{Hash: hash, HasMetadata: new(hasMetadata)}
	for _, domain := range domains {
		torrent.Trackers = append(torrent.Trackers, qbt.TorrentTracker{Url: "https://" + domain + "/announce"})
	}
	if len(torrent.Trackers) > 0 {
		torrent.Tracker = torrent.Trackers[0].Url
	}
	return torrent
}

func TestRuleScope(t *testing.T) {
	const skipWithin = 2 * time.Minute
	byName := &models.RuleCondition{Field: models.FieldName, Operator: models.OperatorContains, Value: "a"}
	pauseReadsPrivate := &models.ActionConditions{Pause: &models.PauseAction{Enabled: true, Condition: privateIs("false", false)}}
	tests := []struct {
		name       string
		pattern    string
		domains    []string
		conditions *models.ActionConditions
		sorting    *models.SortingConfig
		noMetadata bool
		stampAge   time.Duration
		noWindow   bool
		want       scopeAnswer
	}{
		{name: "wildcard matches all", pattern: "*", domains: []string{"tracker.example.com"}, want: scopeIn},
		{name: "wildcard matches empty domains", pattern: "*", domains: nil, want: scopeIn},
		{name: "empty pattern matches nothing", pattern: "", domains: []string{"tracker.example.com"}, want: scopeOtherTracker},
		{name: "exact match", pattern: "tracker.example.com", domains: []string{"tracker.example.com"}, want: scopeIn},
		{name: "exact match case insensitive", pattern: "Tracker.Example.COM", domains: []string{"tracker.example.com"}, want: scopeIn},
		{name: "exact match no match", pattern: "other.tracker.com", domains: []string{"tracker.example.com"}, want: scopeOtherTracker},
		{name: "suffix pattern matches", pattern: ".example.com", domains: []string{"tracker.example.com"}, want: scopeIn},
		{name: "suffix pattern case insensitive", pattern: ".Example.COM", domains: []string{"tracker.example.com"}, want: scopeIn},
		{name: "suffix pattern no match different domain", pattern: ".other.com", domains: []string{"tracker.example.com"}, want: scopeOtherTracker},
		{name: "comma separated first matches", pattern: "tracker.example.com, other.tracker.com", domains: []string{"tracker.example.com"}, want: scopeIn},
		{name: "comma separated second matches", pattern: "other.tracker.com, tracker.example.com", domains: []string{"tracker.example.com"}, want: scopeIn},
		{name: "comma separated none match", pattern: "foo.com, bar.com", domains: []string{"tracker.example.com"}, want: scopeOtherTracker},
		{name: "semicolon separated matches", pattern: "foo.com; tracker.example.com", domains: []string{"tracker.example.com"}, want: scopeIn},
		{name: "pipe separated matches", pattern: "foo.com|tracker.example.com", domains: []string{"tracker.example.com"}, want: scopeIn},
		{name: "glob wildcard prefix", pattern: "*.example.com", domains: []string{"tracker.example.com"}, want: scopeIn},
		{name: "glob wildcard middle", pattern: "tracker.*.com", domains: []string{"tracker.example.com"}, want: scopeIn},
		{name: "glob question mark", pattern: "tracker.exampl?.com", domains: []string{"tracker.example.com"}, want: scopeIn},
		{name: "glob no match", pattern: "*.other.com", domains: []string{"tracker.example.com"}, want: scopeOtherTracker},
		{name: "exclude single tracker match", pattern: "!tracker.example.com", domains: []string{"tracker.example.com"}, want: scopeOtherTracker},
		{name: "exclude single tracker non-match", pattern: "!tracker.example.com", domains: []string{"other.tracker.com"}, want: scopeIn},
		{name: "include and exclude where exclude wins", pattern: "tracker.example.com,!tracker.example.com", domains: []string{"tracker.example.com"}, want: scopeOtherTracker},
		{name: "include and exclude where include matches", pattern: "tracker.example.com,!other.tracker.com", domains: []string{"tracker.example.com"}, want: scopeIn},
		{name: "exclude supports glob", pattern: "!*.example.com", domains: []string{"tracker.example.com"}, want: scopeOtherTracker},
		{name: "multiple domains first matches", pattern: "tracker.example.com", domains: []string{"tracker.example.com", "other.tracker.com"}, want: scopeIn},
		{name: "multiple domains second matches", pattern: "other.tracker.com", domains: []string{"tracker.example.com", "other.tracker.com"}, want: scopeIn},
		{name: "empty domains with non-wildcard pattern", pattern: "tracker.example.com", domains: nil, want: scopeOtherTracker},
		{name: "whitespace in pattern is trimmed", pattern: "  tracker.example.com  ", domains: []string{"tracker.example.com"}, want: scopeIn},

		{name: "no value for a field in the condition of an Action", pattern: "*", conditions: pauseReadsPrivate, noMetadata: true, want: scopeNoValue},
		{name: "no value for a field in another Action", pattern: "*", noMetadata: true, want: scopeNoValue, conditions: &models.ActionConditions{
			Pause:  &models.PauseAction{Enabled: true, Condition: byName},
			Resume: &models.ResumeAction{Enabled: true, Condition: privateIs("true", true)},
		}},
		{name: "no value for the field of the sort", pattern: "*", noMetadata: true, want: scopeNoValue,
			conditions: &models.ActionConditions{Pause: &models.PauseAction{Enabled: true, Condition: byName}},
			sorting:    &models.SortingConfig{Type: models.SortingTypeSimple, Field: models.FieldPrivate}},
		{name: "no value for a field that the rule does not read", pattern: "*", noMetadata: true, want: scopeIn,
			conditions: &models.ActionConditions{Pause: &models.PauseAction{Enabled: true, Condition: byName}}},
		{name: "no value for a field that only a disabled Action reads", pattern: "*", noMetadata: true, want: scopeIn,
			conditions: &models.ActionConditions{Pause: &models.PauseAction{Enabled: false, Condition: privateIs("false", false)}}},
		{name: "a value for a field that the rule reads", pattern: "*", conditions: pauseReadsPrivate, want: scopeIn},

		{name: "in the Skip window", pattern: "*", stampAge: time.Minute, want: scopeSkipWindow},
		{name: "the stamp is older than the Skip window", pattern: "*", stampAge: skipWithin, want: scopeIn},
		{name: "no Skip window", pattern: "*", stampAge: time.Minute, noWindow: true, want: scopeIn},

		{name: "the Skip window comes before the tracker pattern", pattern: "other.tracker.com", domains: []string{"tracker.example.com"}, stampAge: time.Minute, want: scopeSkipWindow},
		{name: "the Skip window comes before the value", pattern: "*", conditions: pauseReadsPrivate, noMetadata: true, stampAge: time.Minute, want: scopeSkipWindow},
		{name: "the tracker pattern comes before the value", pattern: "other.tracker.com", domains: []string{"tracker.example.com"}, conditions: pauseReadsPrivate, noMetadata: true, want: scopeOtherTracker},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			const instanceID = 1
			now := time.Now()
			svc := &Service{cfg: Config{SkipWithin: skipWithin}}
			torrent := scopeTestTorrent("t", !tt.noMetadata, tt.domains...)
			if tt.stampAge > 0 {
				svc.startSkipWindow(instanceID, []string{torrent.Hash}, now.Add(-tt.stampAge))
			}
			var skipWindow map[string]struct{}
			if !tt.noWindow {
				skipWindow = svc.skipWindow(instanceID, now)
			}
			rule := &models.Automation{ID: 1, TrackerPattern: tt.pattern, Conditions: tt.conditions, SortingConfig: tt.sorting}

			got := newRuleScope([]*models.Automation{rule}, skipWindow, trackerLookupOf(torrent)).answer(rule, &torrent)

			require.Equal(t, tt.want, got)
		})
	}
}

func TestRuleScope_GroupDropsMember(t *testing.T) {
	const tracker = "tracker.example.com"
	torrentByHash := map[string]qbt.Torrent{
		"withmeta":  scopeTestTorrent("withmeta", true, tracker),
		"magnet":    scopeTestTorrent("magnet", false, tracker),
		"elsewhere": scopeTestTorrent("elsewhere", true, "other.tracker.com"),
		"deleting":  scopeTestTorrent("deleting", true, tracker),
	}
	readsPrivate := &models.Automation{ID: 1, TrackerPattern: tracker, Conditions: &models.ActionConditions{
		Pause: &models.PauseAction{Enabled: true, Condition: privateIs("false", false)},
	}}
	readsName := &models.Automation{ID: 2, TrackerPattern: tracker, Conditions: &models.ActionConditions{
		Pause: &models.PauseAction{Enabled: true, Condition: &models.RuleCondition{Field: models.FieldName, Operator: models.OperatorContains, Value: "a"}},
	}}
	scope := newRuleScope([]*models.Automation{readsPrivate, readsName}, map[string]struct{}{"deleting": {}}, nil)
	tests := []struct {
		name   string
		rule   *models.Automation
		member string
		want   bool
	}{
		{"a member with no value in a rule that reads the field", readsPrivate, "magnet", true},
		{"the same member in a rule that does not read the field", readsName, "magnet", false},
		{"a member on another tracker", readsPrivate, "elsewhere", false},
		{"a member in the Skip window", readsPrivate, "deleting", false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := scope.groupDropsMember(tt.rule, []string{"withmeta", tt.member}, torrentRefMap(torrentByHash))

			require.Equal(t, tt.want, got)
		})
	}
}

func TestRun_SkipWindowStopsASecondDelete(t *testing.T) {
	svc, instanceID, stub := newSkipTestService(t, webAPIQbit52)
	rule := parityDeleteRule(DeleteModeKeepFiles, &models.RuleCondition{Field: models.FieldName, Operator: models.OperatorEqual, Value: "withmeta"})
	rule.ID = 1
	run := func() {
		t.Helper()
		_, err := svc.applyRulesForInstance(t.Context(), instanceID, true, []*models.Automation{rule}, false)
		require.NoError(t, err)
	}

	run()
	require.Equal(t, []string{withMetaHash}, deletedHashes(stub))

	run()
	require.Equal(t, []string{withMetaHash}, deletedHashes(stub), "the run inside the Skip window sent a second delete")

	svc.startSkipWindow(instanceID, []string{withMetaHash}, time.Now().Add(-svc.cfg.SkipWithin))
	run()
	require.Equal(t, []string{withMetaHash, withMetaHash}, deletedHashes(stub))
}

func TestPreview_TorrentWithoutMetadataThatKeepsAManagedTagIsNoTagMatch(t *testing.T) {
	const torrents = `{
		"` + withMetaHash + `": {"name": "withmeta", "progress": 1, "state": "stalledUP", "save_path": "/data", "content_path": "/data/withmeta", "has_metadata": true, "private": false},
		"` + magnetHash + `": {"name": "magnet", "progress": 0, "state": "metaDL", "save_path": "/data", "content_path": "/data/magnet", "has_metadata": false, "tags": "managed"}
	}`
	stub := newStubQbt(t, torrents)
	stub.webAPIVersion = webAPIQbit52
	svc, _, instanceIDs := newStubService(t, nil, stub)
	rule := &models.Automation{ID: 1, Name: "tags", TrackerPattern: "*", Enabled: true, Conditions: &models.ActionConditions{
		Tags: []*models.TagAction{{Enabled: true, Tags: []string{"managed"}, Mode: models.TagModeFull, DeleteFromClient: true, Condition: privateIs("false", false)}},
	}}

	preview, err := svc.PreviewTagRule(t.Context(), instanceIDs[0], rule, 10, 0)

	require.NoError(t, err)
	require.Equal(t, 1, preview.TotalMatches)
	require.Equal(t, withMetaHash, preview.Examples[0].Hash)
}

func TestRuleScope_DomainDeduplicationAndFallback(t *testing.T) {
	t.Parallel()

	const (
		hashEmpty    = "eeee000000000000000000000000000000000001"
		hashSingle   = "eeee000000000000000000000000000000000002"
		hashPair     = "eeee000000000000000000000000000000000003"
		hashMulti    = "eeee000000000000000000000000000000000004"
		hashFallback = "eeee000000000000000000000000000000000005"
	)

	lookup := trackerLookupOf(
		qbt.Torrent{
			Hash: hashSingle,
			Trackers: []qbt.TorrentTracker{
				{Url: "https://ALPHA.example.invalid/announce1"},
				{Url: "https://alpha.example.invalid/announce2"},
				{Url: "** [DHT] **"},
			},
		},
		qbt.Torrent{
			Hash: hashPair,
			Trackers: []qbt.TorrentTracker{
				{Url: "https://zeta.example.invalid/announce"},
				{Url: "https://beta.example.invalid/announce"},
				{Url: "https://beta.example.invalid/other"},
			},
		},
		qbt.Torrent{
			Hash: hashMulti,
			Trackers: []qbt.TorrentTracker{
				{Url: "https://delta.example.invalid/announce"},
				{Url: "https://beta.example.invalid/announce"},
				{Url: "https://gamma.example.invalid/announce"},
				{Url: "https://delta.example.invalid/other"},
			},
		},
	)
	scope := newRuleScope(nil, nil, lookup)

	cases := []struct {
		name    string
		torrent qbt.Torrent
		want    []string
	}{
		{name: "empty", torrent: qbt.Torrent{Hash: hashEmpty}, want: []string{}},
		{name: "deduped single domain", torrent: qbt.Torrent{Hash: hashSingle, Tracker: "https://alpha.example.invalid/announce1"}, want: []string{"alpha.example.invalid"}},
		{name: "sorted pair without primary tracker", torrent: qbt.Torrent{Hash: hashPair}, want: []string{"beta.example.invalid", "zeta.example.invalid"}},
		{name: "sorted three or more domains", torrent: qbt.Torrent{Hash: hashMulti, Tracker: "https://alpha.example.invalid/announce"}, want: []string{"alpha.example.invalid", "beta.example.invalid", "delta.example.invalid", "gamma.example.invalid"}},
		{name: "fallback to sanitized host", torrent: qbt.Torrent{Hash: hashFallback, Tracker: "** [DHT] **"}, want: []string{"DHT"}},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := scope.trackerDomains(&tc.torrent)
			require.Equal(t, tc.want, got)
			require.Equal(t, len(got), cap(got))
			require.Equal(t, tc.want, scope.trackerDomains(&tc.torrent))
		})
	}
}

func TestRuleScope_PatternMatchesDomainsSeenInAnotherOrder(t *testing.T) {
	first := scopeTestTorrent(withMetaHash, true, "alpha.example.invalid")
	second := scopeTestTorrent(magnetHash, true, "beta.example.invalid")
	scope := noSkipWindow()
	alpha := &models.Automation{TrackerPattern: "alpha.example.invalid"}
	beta := &models.Automation{TrackerPattern: "beta.example.invalid"}

	require.Equal(t, scopeIn, scope.answer(alpha, &first))
	require.Equal(t, scopeOtherTracker, scope.answer(alpha, &second))
	require.Equal(t, scopeIn, scope.answer(beta, &second))
	require.Equal(t, scopeOtherTracker, scope.answer(beta, &first))

	both := &models.Automation{TrackerPattern: "*.example.invalid"}
	require.Equal(t, scopeIn, scope.answer(both, &second))
	require.Equal(t, scopeIn, scope.answer(both, &first))
}

func TestRuleScope_UsesTheSuppliedTrackerForTheSameHash(t *testing.T) {
	scope := noSkipWindow()
	before := scopeTestTorrent(withMetaHash, true, "alpha.example.invalid")
	after := scopeTestTorrent(withMetaHash, true, "beta.example.invalid")
	rule := &models.Automation{TrackerPattern: "beta.example.invalid"}

	require.Equal(t, scopeOtherTracker, scope.answer(rule, &before))
	require.Equal(t, scopeIn, scope.answer(rule, &after))
}
