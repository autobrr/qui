// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"fmt"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

const (
	lookupHashTwoTrackers = "aaaa000000000000000000000000000000000001"
	lookupHashOneTracker  = "aaaa000000000000000000000000000000000002"
)

func newTrackerStub(t *testing.T, webAPI string) *stubQbt {
	t.Helper()

	stub := newStubQbt(t, fmt.Sprintf(`{%q:{"name":"Quiet.Harbor.2024.1080p.WEB-DL-GRP","tracker":"https://alpha.example.invalid/announce","state":"stalledUP","progress":1,"save_path":"/data","has_other_announce_error":true},`+
		`%q:{"name":"Night.Ferry.2023.720p.BluRay-GRP","tracker":"https://gamma.example.invalid/announce","state":"stalledUP","progress":1,"save_path":"/data"}}`,
		lookupHashTwoTrackers, lookupHashOneTracker))
	stub.webAPIVersion = webAPI
	stub.trackers = fmt.Sprintf(`{"https://alpha.example.invalid/announce":[%q],"https://beta.example.invalid/announce":[%[1]q],"https://gamma.example.invalid/announce":[%q]}`,
		lookupHashTwoTrackers, lookupHashOneTracker)
	stub.trackerInfo = fmt.Sprintf(`[{"hash":%q,"trackers":[{"url":"https://alpha.example.invalid/announce","status":4,"msg":"timed out"},{"url":"https://beta.example.invalid/announce","status":2,"msg":""}]},`+
		`{"hash":%q,"trackers":[{"url":"https://gamma.example.invalid/announce","status":2,"msg":""}]}]`,
		lookupHashTwoTrackers, lookupHashOneTracker)
	return stub
}

func tagRuleWhen(pattern string, cond *models.RuleCondition) *models.Automation {
	return &models.Automation{
		Name:           "tracker tag",
		TrackerPattern: pattern,
		Enabled:        true,
		Conditions: &models.ActionConditions{Tags: []*models.TagAction{{
			Enabled:   true,
			Tags:      []string{"managed"},
			Condition: cond,
		}}},
	}
}

func TestTrackerRulesMatchTheSameTorrentsFromTheLookup(t *testing.T) {
	trackersHaveBeta := &models.RuleCondition{Field: FieldTrackers, Operator: models.OperatorContains, Value: "beta.example.invalid"}
	rules := []struct {
		name  string
		rule  *models.Automation
		other *models.Automation
		want  []string
	}{
		{name: "pattern alone", rule: tagRuleWhen("beta.example.invalid", nil), want: []string{lookupHashTwoTrackers}},
		{
			name:  "pattern alongside a tracker condition",
			rule:  tagRuleWhen("beta.example.invalid", nil),
			other: tagRuleWhen("*", &models.RuleCondition{Field: FieldTrackers, Operator: models.OperatorContains, Value: "absent.example.invalid"}),
			want:  []string{lookupHashTwoTrackers},
		},
		{name: "tracker list", rule: tagRuleWhen("*", trackersHaveBeta), want: []string{lookupHashTwoTrackers}},
		{name: "negated tracker list", rule: tagRuleWhen("*", &models.RuleCondition{Field: FieldTrackers, Operator: models.OperatorNotContains, Value: "beta.example.invalid"}), want: []string{lookupHashOneTracker}},
		{name: "tracker pattern", rule: tagRuleWhen("beta.example.invalid", &models.RuleCondition{Field: FieldTrackers, Operator: models.OperatorContains, Value: "example.invalid"}), want: []string{lookupHashTwoTrackers}},
		{name: "tracker status", rule: tagRuleWhen("*", &models.RuleCondition{Field: FieldTrackerStatus, Operator: models.OperatorEqual, Value: "error"}), want: []string{lookupHashTwoTrackers}},
		{name: "tracker message", rule: tagRuleWhen("*", &models.RuleCondition{Field: FieldTrackerMessage, Operator: models.OperatorContains, Value: "timed out"}), want: []string{lookupHashTwoTrackers}},
	}
	versions := []struct {
		name       string
		webAPI     string
		noTrackers bool
	}{
		{name: "below qBittorrent 5.1", webAPI: "2.10.0", noTrackers: true},
		{name: "qBittorrent 5.1", webAPI: "2.11.4"},
		{name: "qBittorrent 5.2", webAPI: webAPIQbit52},
	}

	for _, version := range versions {
		for _, tc := range rules {
			t.Run(version.name+"/"+tc.name, func(t *testing.T) {
				stub := newTrackerStub(t, version.webAPI)
				svc, _, instanceIDs := newStubService(t, nil, stub)
				instanceID := instanceIDs[0]

				want := tc.want
				if version.noTrackers {
					want = nil
					if cond := tc.rule.Conditions.Tags[0].Condition; cond != nil && cond.Operator == models.OperatorNotContains {
						want = []string{lookupHashTwoTrackers, lookupHashOneTracker}
					}
				}

				preview, err := svc.PreviewTagRule(t.Context(), instanceID, tc.rule, 100, 0)
				require.NoError(t, err)
				previewHashes := make([]string, 0, len(preview.Examples))
				for _, example := range preview.Examples {
					previewHashes = append(previewHashes, example.Hash)
				}
				assert.ElementsMatch(t, want, previewHashes, "preview")

				var activities []*models.AutomationActivity
				if tc.other == nil {
					activities, err = svc.ApplyRuleDryRun(t.Context(), instanceID, tc.rule)
				} else {
					tc.other.ID = 2
					activities, err = svc.applyRulesForInstance(t.Context(), instanceID, true, []*models.Automation{tc.rule, tc.other}, true)
				}
				require.NoError(t, err)
				require.ElementsMatch(t, want, dryRunActivityHashes(t, svc, instanceID, activities)["tag"], "dry run")
				syncSealed(t, svc, instanceID)
			})
		}
	}
}

func TestMixedPassUsesSyncedTrackersAfterExternalEdit(t *testing.T) {
	stub := newTrackerStub(t, webAPIQbit52)
	svc, _, ids := newStubService(t, nil, stub)
	id := ids[0]
	message := tagRuleWhen("*", &models.RuleCondition{Field: FieldTrackerMessage, Operator: models.OperatorContains, Value: "timed out"})
	message.ID = 1
	preview, err := svc.PreviewTagRule(t.Context(), id, message, 100, 0)
	require.NoError(t, err)
	require.Equal(t, 1, preview.TotalMatches)

	stub.mu.Lock()
	stub.trackers = strings.ReplaceAll(stub.trackers, "beta.example.invalid", "delta.example.invalid")
	stub.trackerInfo = strings.ReplaceAll(stub.trackerInfo, "beta.example.invalid", "delta.example.invalid")
	stub.mu.Unlock()
	syncSealed(t, svc, id)

	removed := parityDeleteRule(DeleteModeKeepFiles, ratioBelow("1"))
	removed.ID = 2
	removed.TrackerPattern = "beta.example.invalid"
	added := &models.Automation{
		ID: 3, Enabled: true, TrackerPattern: "*",
		Conditions: &models.ActionConditions{Category: &models.CategoryAction{
			Enabled: true, Category: "archive",
			Condition: &models.RuleCondition{Field: FieldTrackers, Operator: models.OperatorContains, Value: "delta.example.invalid"},
		}},
	}
	preview, err = svc.PreviewDeleteRule(t.Context(), id, removed, 100, 0, "")
	require.NoError(t, err)
	require.Zero(t, preview.TotalMatches)
	activities, err := svc.applyRulesForInstance(t.Context(), id, true, []*models.Automation{message, removed, added}, true)
	require.NoError(t, err)
	hashes := dryRunActivityHashes(t, svc, id, activities)
	assert.Empty(t, hashes["delete"])
	assert.Equal(t, []string{lookupHashTwoTrackers}, hashes["category"])
	assert.Empty(t, hashes["tag"], "message rules wait for details of the new tracker")
}

func TestUnscopedGroupSizeUsesTrackersFromTheDefaultGroup(t *testing.T) {
	stub := newTrackerStub(t, "2.11.4")
	stub.trackers = fmt.Sprintf(`{"https://alpha.example.invalid/announce":[%q,%q],"https://beta.example.invalid/announce":[%[1]q],"https://gamma.example.invalid/announce":[%[2]q]}`,
		lookupHashTwoTrackers, lookupHashOneTracker)
	svc, _, ids := newStubService(t, nil, stub)
	rule := tagRuleWhen("*", &models.RuleCondition{Field: FieldGroupSize, Operator: OperatorEqual, Value: "2"})
	rule.Conditions.Grouping = &models.GroupingConfig{
		Groups: []models.GroupDefinition{{ID: GroupCrossSeedContentSavePath, Keys: []string{groupKeyTrackerDomain}}},
	}
	require.NoError(t, ValidateRule(rule, nil))
	require.NoError(t, ConditionGroupIDsError(rule.Conditions))

	preview, err := svc.PreviewTagRule(t.Context(), ids[0], rule, 100, 0)
	require.NoError(t, err)
	assert.Equal(t, 2, preview.TotalMatches)
	activities, err := svc.ApplyRuleDryRun(t.Context(), ids[0], rule)
	require.NoError(t, err)
	require.ElementsMatch(t, []string{lookupHashTwoTrackers, lookupHashOneTracker}, dryRunActivityHashes(t, svc, ids[0], activities)["tag"])
}

func TestPassSeesAPauseBeforeTheNextSync(t *testing.T) {
	svc, instanceID := newDryRunParityService(t, defaultParityFixture())
	require.NoError(t, svc.syncManager.BulkAction(t.Context(), instanceID, []string{parityHash}, "pause"))

	rule := tagRuleWhen("*", &models.RuleCondition{Field: FieldState, Operator: models.OperatorEqual, Value: "paused"})
	activities, err := svc.ApplyRuleDryRun(t.Context(), instanceID, rule)
	require.NoError(t, err)
	require.Equal(t, []string{parityHash}, dryRunActivityHashes(t, svc, instanceID, activities)["tag"])
	syncSealed(t, svc, instanceID)
}

func syncSealed(t *testing.T, svc *Service, instanceID int) {
	t.Helper()
	client, err := svc.syncManager.GetClient(t.Context(), instanceID)
	require.NoError(t, err)
	require.NoError(t, client.SyncOwner().Sync(t.Context()))
}

func torrentRefMap(torrents map[string]qbt.Torrent) map[string]*qbt.Torrent {
	refs := make(map[string]*qbt.Torrent, len(torrents))
	for hash, torrent := range torrents {
		refs[hash] = &torrent
	}
	return refs
}

func trackerLookupOf(torrents ...qbt.Torrent) qbittorrent.TrackerLookup {
	lookup := qbittorrent.TrackerLookup{}
	for _, torrent := range torrents {
		if len(torrent.Trackers) > 0 {
			lookup[torrent.Hash] = torrent.Trackers
		}
	}
	return lookup
}

func withTrackerLookup(ctx *EvalContext, torrent qbt.Torrent) *EvalContext {
	if len(torrent.Trackers) == 0 {
		return ctx
	}
	var out EvalContext
	if ctx != nil {
		out = *ctx
	}
	out.trackers = trackerLookupOf(torrent)
	out.trackerDetails = out.trackers
	return &out
}

func TestStaleTrackerDetailsForSingleTracker(t *testing.T) {
	torrents := []*qbt.Torrent{{Hash: lookupHashOneTracker}}
	alpha := qbittorrent.TrackerLookup{lookupHashOneTracker: {{Url: "https://alpha.example.invalid"}}}
	beta := qbittorrent.TrackerLookup{lookupHashOneTracker: {{Url: "https://beta.example.invalid"}}}
	for _, tc := range []struct {
		name            string
		synced, details qbittorrent.TrackerLookup
		stale           bool
	}{
		{"unchanged", alpha, alpha, false},
		{"replaced", beta, alpha, true},
		{"removed", nil, alpha, true},
		{"added", alpha, nil, true},
		{"no trackers", nil, nil, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := staleTrackerDetails(torrents, tc.synced, tc.details)
			require.Equal(t, tc.stale, got[lookupHashOneTracker])
		})
	}
}

func TestDeleteIgnoresDetailsOfRemovedTrackers(t *testing.T) {
	stub := newTrackerStub(t, webAPIQbit52)
	stub.trackerInfo = strings.Replace(stub.trackerInfo, `"status":2,"msg":""`, `"status":2,"msg":"retired"`, 1)
	svc, _, ids := newStubService(t, nil, stub)
	id := ids[0]
	message := &models.RuleCondition{Field: FieldTrackerMessage, Operator: models.OperatorContains, Value: "retired"}
	preview, err := svc.PreviewTagRule(t.Context(), id, tagRuleWhen("*", message), 100, 0)
	require.NoError(t, err)
	require.Equal(t, 1, preview.TotalMatches)

	stub.mu.Lock()
	stub.trackers = strings.ReplaceAll(stub.trackers, "beta.example.invalid", "delta.example.invalid")
	stub.trackerInfo = strings.ReplaceAll(strings.ReplaceAll(stub.trackerInfo, "beta.example.invalid", "delta.example.invalid"), "retired", "")
	stub.mu.Unlock()
	syncSealed(t, svc, id)

	rule := parityDeleteRule(DeleteModeWithFiles, message)
	rule.ID = 1
	rule.TrackerPattern = "delta.example.invalid"
	_, err = svc.applyRulesForInstance(t.Context(), id, true, []*models.Automation{rule}, false)
	require.NoError(t, err)
	require.Empty(t, runDeletedHashes(stub))

	message.Negate = true
	_, err = svc.applyRulesForInstance(t.Context(), id, true, []*models.Automation{rule}, false)
	require.NoError(t, err)
	require.Empty(t, runDeletedHashes(stub))

	rule.Conditions.Delete.Condition = &models.RuleCondition{Field: FieldTrackerStatus, Operator: models.OperatorEqual, Value: "working", Negate: true}
	_, err = svc.applyRulesForInstance(t.Context(), id, true, []*models.Automation{rule}, false)
	require.NoError(t, err)
	require.Empty(t, runDeletedHashes(stub))

	rule.Conditions.Delete.Condition = &models.RuleCondition{Field: FieldTrackerStatus, Operator: models.OperatorEqual, Value: "error"}
	draft := *rule
	draft.Enabled = false
	preview, err = svc.PreviewDeleteRule(t.Context(), id, &draft, 100, 0, "")
	require.NoError(t, err)
	require.Zero(t, preview.TotalMatches)

	stub.mu.Lock()
	stub.torrents = strings.Replace(stub.torrents, `"has_other_announce_error":true`, `"has_other_announce_error":false`, 1)
	stub.mu.Unlock()
	syncSealed(t, svc, id)
	preview, err = svc.PreviewDeleteRule(t.Context(), id, &draft, 100, 0, "")
	require.NoError(t, err)
	require.Equal(t, 1, preview.TotalMatches)
	_, err = svc.applyRulesForInstance(t.Context(), id, true, []*models.Automation{rule}, false)
	require.NoError(t, err)
	require.Equal(t, []string{lookupHashTwoTrackers}, runDeletedHashes(stub))
}

type syncDuringClaimCheck func()

func (syncNow syncDuringClaimCheck) ClaimCheck(int) func(string) bool {
	syncNow()
	return nil
}

func TestDeleteDoesNotCombineOldAgeWithReplacementTrackers(t *testing.T) {
	stub := newTrackerStub(t, webAPIQbit52)
	stub.torrents = strings.Replace(stub.torrents, `"name":`, `"added_on":1,"name":`, 1)
	svc, _, ids := newStubService(t, nil, stub)
	id := ids[0]
	rule := parityDeleteRule(DeleteModeWithFiles, &models.RuleCondition{Field: FieldAddedOn, Operator: models.OperatorGreaterThan, Value: "86400"})
	rule.ID = 1
	rule.TrackerPattern = "delta.example.invalid"
	svc.SetClaimedTorrents(syncDuringClaimCheck(func() {
		stub.mu.Lock()
		stub.torrents = strings.Replace(stub.torrents, `"added_on":1`, fmt.Sprintf(`"added_on":%d`, svc.now().Unix()), 1)
		stub.trackers = strings.ReplaceAll(stub.trackers, "beta.example.invalid", "delta.example.invalid")
		stub.mu.Unlock()
		syncSealed(t, svc, id)
	}))
	_, err := svc.applyRulesForInstance(t.Context(), id, true, []*models.Automation{rule}, false)
	require.NoError(t, err)
	require.Empty(t, runDeletedHashes(stub))

	svc.SetClaimedTorrents(nil)
	rule.Conditions.Delete.Condition = ratioBelow("1")
	_, err = svc.applyRulesForInstance(t.Context(), id, true, []*models.Automation{rule}, false)
	require.NoError(t, err)
	require.Equal(t, []string{lookupHashTwoTrackers}, runDeletedHashes(stub))
}
