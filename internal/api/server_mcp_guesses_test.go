// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"fmt"
	"regexp"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func TestMCPTorrentToolsTestNoGuessOfAHiddenValue(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0")
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))
	standIn := standInFor(t, session, listHashMovie)

	t.Run("a sort by the hash", func(t *testing.T) {
		result := callTool(t, session, "search_torrents", `{"instance_id":1,"sort":"hash"}`)
		require.True(t, result.IsError, toolText(result))
	})

	t.Run("a tracker address for the torrents", func(t *testing.T) {
		for _, tc := range []struct {
			tool, input string
		}{
			{"change_torrents", `{"instance_id":1,"action":"addTrackers","hashes":["` + standIn + `"],"options":{"trackerURLs":"https://listener.example.invalid/announce"}}`},
			{"write_operation", `{"operation":"POST /instances/{instanceID}/torrents/{hash}/trackers","path":{"instanceID":1,"hash":"` + standIn + `"},"body":{"urls":"https://listener.example.invalid/announce"}}`},
			{"write_operation", `{"operation":"POST /instances/{instanceID}/torrents/add-peers","path":{"instanceID":1},"body":{"hashes":["` + standIn + `"],"peers":["192.0.2.1:6881"]}}`},
		} {
			result := callTool(t, session, tc.tool, tc.input)
			require.True(t, result.IsError, "%s answers %s", tc.tool, toolText(result))
			require.Contains(t, toolText(result), "off limits", tc.tool)
			require.Contains(t, toolText(result), "sends the info hash", tc.tool)
		}
		require.Empty(t, rig.writes.list(), "qBittorrent gets no address from an MCP client")
	})
}

func TestMCPRuleToolsRefuseARuleThatReadsAHiddenValue(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))
	rulesBefore, err := rig.deps.AutomationStore.List(t.Context(), models.InstanceRuleOwner(1))
	require.NoError(t, err)
	tagWhen := func(condition string) string {
		return `{"name":"draft","trackerPattern":"*","conditions":{"schemaVersion":"1","tag":{"enabled":true,"tags":["seen"],"mode":"add","condition":` + condition + `}}}`
	}
	rule := tagWhen(`{"field":"HASH","operator":"EQUAL","value":"` + stubHashA + `"}`)

	for _, tool := range []string{"preview_automation", "dry_run_automation", "save_automation"} {
		result := callTool(t, session, tool, `{"instance_id":1,"rule":`+rule+`}`)
		require.True(t, result.IsError, "%s answers %s", tool, toolText(result))
		require.Contains(t, toolText(result), "cannot test HASH", tool)
		require.Contains(t, toolText(result), "the user adds this in qui", tool)
		require.NotContains(t, toolText(result), stubHashA, tool)

		on := `"instance_id":1,`
		if tool == "save_automation" {
			on = ""
		}
		global := callTool(t, session, tool, `{`+on+`"global":true,"rule":`+rule+`}`)
		require.True(t, global.IsError, "%s answers %s for a global rule", tool, toolText(global))
		require.Contains(t, toolText(global), "cannot test HASH", tool)
	}
	rulesAfter, err := rig.deps.AutomationStore.List(t.Context(), models.InstanceRuleOwner(1))
	require.NoError(t, err)
	require.Len(t, rulesAfter, len(rulesBefore), "qui saves no rule that it refuses")
}

func TestMCPSaveAutomationKeepsAHiddenReadThatTheUserSaved(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))
	condition := &models.RuleCondition{Field: models.FieldComment, Operator: models.OperatorContains, Value: "twelve"}
	saved, err := rig.deps.AutomationStore.Create(t.Context(), &models.Automation{
		Owner: models.InstanceRuleOwner(1), Name: "by the user", TrackerPattern: "*", Enabled: true, DryRun: true,
		Conditions: &models.ActionConditions{SchemaVersion: "1", Tag: &models.TagAction{Enabled: true, Tags: []string{"seen"}, Mode: "add", Condition: condition}},
	})
	require.NoError(t, err)

	renamed := callTool(t, session, "save_automation", fmt.Sprintf(`{"instance_id":1,"rule_id":%d,"rule":{"name":"renamed"}}`, saved.ID))
	require.False(t, renamed.IsError, toolText(renamed))
	stored, err := rig.deps.AutomationStore.Get(t.Context(), models.InstanceRuleOwner(1), saved.ID)
	require.NoError(t, err)
	require.Equal(t, "renamed", stored.Name)
	require.Equal(t, models.FieldComment, stored.Conditions.Tag.Condition.Field, "the rule keeps the condition of the user")

	changed := callTool(t, session, "save_automation", fmt.Sprintf(`{"instance_id":1,"rule_id":%d,"rule":{"conditions":{"schemaVersion":"1","tag":{"enabled":true,"tags":["seen"],"mode":"add",`+
		`"condition":{"field":"COMMENT","operator":"CONTAINS","value":"eleven"}}}}}`, saved.ID))
	require.True(t, changed.IsError, toolText(changed))
	require.Contains(t, toolText(changed), "cannot test COMMENT")
}

func TestMCPReadLogsFindsNoLineByAPartOfAHash(t *testing.T) {
	text := joinLines(fixtureLines(3)) +
		`{"level":"info","time":"2026-11-30T21:00:00Z","message":"recheck of ` + listHashMovie + ` done"}` + "\n" +
		`{"level":"info","time":"2026-11-30T21:00:01Z","message":"fetched https://tracker.example.invalid/torrents.php?id=12&torrentid=345"}` + "\n"
	rig := newLogsRig(t, text)

	file := plainLog
	whole := readLogs(t, rig.calls, fmt.Sprintf(`{"file":%q}`, file)).Text
	require.NotContains(t, whole, listHashMovie)
	require.NotContains(t, whole, "torrentid")
	standIn := regexp.MustCompile(`qui-[a-z2-7]{48}`).FindString(whole)
	require.NotEmpty(t, standIn, whole)

	for _, guess := range []string{listHashMovie[:12], listHashMovie[:39], listHashMovie[1:], "torrentid=345", "torrents.php", "id=12"} {
		require.Empty(t, readLogs(t, rig.calls, fmt.Sprintf(`{"file":%q,"text":%q}`, file, guess)).Text, "a text search finds %s", guess)
	}
	for _, known := range []string{standIn, listHashMovie, "recheck of"} {
		found := readLogs(t, rig.calls, fmt.Sprintf(`{"file":%q,"text":%q}`, file, known)).Text
		require.Contains(t, found, "recheck of "+standIn+" done", "a text search for %s", known)
	}
	require.Contains(t, readLogs(t, rig.calls, fmt.Sprintf(`{"file":%q,"text":"tracker.example.invalid"}`, file)).Text, "fetched https://tracker.example.invalid/...")
}
