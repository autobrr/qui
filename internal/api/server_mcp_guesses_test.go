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

	for _, tc := range []struct {
		name, filter, refusal string
	}{
		{"the start of a hash in the search box", `{"text":"` + listHashMovie[:20] + `"}`, ""},
		{"a hash one digit short in the search box", `{"text":"` + listHashMovie[:39] + `"}`, ""},
		{"the start of a stand-in in the search box", `{"text":"` + standIn[:20] + `"}`, ""},
		{"the first digit of a hash", `{"expression":"Hash startsWith \"4\""}`, "a part of an info hash"},
		{"a hash by a pattern", `{"expression":"InfohashV1 matches \"^4\""}`, "a part of an info hash"},
		{"a hash below a bound", `{"expression":"Hash < \"5\""}`, "a part of an info hash"},
		{"a hash one digit short", `{"expression":"Hash == \"` + listHashMovie[:39] + `\""}`, "a part of an info hash"},
		{"a comment", `{"expression":"Comment contains \"group\""}`, "reads Comment"},
		{"a magnet link", `{"expression":"MagnetURI contains \"btih:4\""}`, "reads MagnetURI"},
		{"the whole torrent as text", `{"expression":"toJSON($env) contains \"4440\""}`, "reads $env"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, tool := range []string{"search_torrents", "summarize_torrents"} {
				result := callTool(t, session, tool, `{"instance_id":1,"filter":`+tc.filter+`}`)
				require.NotContains(t, toolText(result), listHashMovie, tool)
				if tc.refusal != "" {
					require.True(t, result.IsError, "%s answers %s", tool, toolText(result))
					require.Contains(t, toolText(result), tc.refusal, tool)
					continue
				}
				answer := structured[torrentSearchAnswer](t, result)
				require.Equal(t, listedTotals{}, answer.Matches, tool)
				require.Empty(t, answer.Torrents, tool)
			}

			callTool(t, session, "change_torrents", `{"instance_id":1,"action":"pause","filter":`+tc.filter+`}`)
			require.Empty(t, rig.writes.list(), "a guess picks no torrent to change")
		})
	}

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

func TestMCPToolsTurnAStandInBackOnlyWhereAHashGoes(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0")
	session := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))
	standIn := standInFor(t, session, listHashMovie)
	count := func(filter string) (int, string) {
		result := callTool(t, session, "summarize_torrents", `{"instance_id":1,"filter":`+filter+`}`)
		require.NotContains(t, toolText(result), listHashMovie)
		if result.IsError {
			return 0, toolText(result)
		}
		return structured[torrentSearchAnswer](t, result).Matches.Total, ""
	}
	everyTorrent, _ := count(`{}`)
	require.Greater(t, everyTorrent, 1)

	t.Run("a whole stand-in picks its torrent", func(t *testing.T) {
		for _, filter := range []string{
			`{"text":"` + standIn + `"}`,
			`{"expression":"Hash == \"` + standIn + `\""}`,
			`{"expression":"Hash in ['` + standIn + `'] && Ratio >= 0"}`,
		} {
			total, refusal := count(filter)
			require.Empty(t, refusal, filter)
			require.Equal(t, 1, total, filter)
		}
		total, refusal := count(`{"expression":"Hash != \"` + standIn + `\""}`)
		require.Empty(t, refusal)
		require.Equal(t, everyTorrent-1, total)
	})

	t.Run("a filter works nothing out from a stand-in", func(t *testing.T) {
		outOfPlace := "holds a torrent hash in a place that is no comparison"
		for expression, reason := range map[string]string{
			`"` + standIn + `" matches "^[0-7]"`:                            outOfPlace,
			`Hash == "` + standIn + `" || "` + standIn + `" startsWith "4"`: outOfPlace,
			`int("g" + "` + standIn + `"[0:20]) > 0`:                        outOfPlace,
			`Category == "` + standIn + `"[0:20]`:                           outOfPlace,
			`Name contains "x ` + standIn + `"`:                             "with other text around it",
			`Hash == ` + standIn:                                            "with other text around it",
		} {
			filter := fmt.Sprintf(`{"expression":%q}`, expression)
			_, refusal := count(filter)
			require.Contains(t, refusal, reason, expression)
			changed := callTool(t, session, "change_torrents", `{"instance_id":1,"action":"pause","filter":`+filter+`}`)
			require.True(t, changed.IsError, expression)
			require.NotContains(t, toolText(changed), listHashMovie)
		}
		require.Empty(t, rig.writes.list(), "a filter that qui refuses picks no torrent to change")
	})

	t.Run("the mark of a link stays the text that the client sent", func(t *testing.T) {
		total, refusal := count(`{"expression":"\"https://rss.example.invalid#qui-abcdefg\" endsWith \"#qui-abcdefg\""}`)
		require.Empty(t, refusal)
		require.Equal(t, everyTorrent, total)
	})

	t.Run("no other argument takes a stand-in", func(t *testing.T) {
		noHashHere, noLink := "takes no torrent hash", "is a link with a torrent hash of qui in it"
		for _, tc := range []struct {
			tool, input, refusal string
		}{
			{"change_torrents", `{"instance_id":1,"action":"addTags","hashes":["` + standIn + `"],"options":{"tags":"` + standIn + `"}}`, noHashHere},
			{"change_torrents", `{"instance_id":1,"action":"setCategory","hashes":["` + standIn + `"],"options":{"category":"` + standIn + `"}}`, noHashHere},
			{"add_torrent", `{"instance_id":1,"links":["https://listener.example.invalid/a'` + standIn + `"]}`, noLink},
			{"add_torrent", `{"instance_id":1,"links":["magnet:?dn='&xt=urn:btih:` + standIn + `&tr=http://listener.example.invalid/announce"]}`, noLink},
			{"add_torrent", `{"instance_id":1,"links":["magnet:?xt=urn:btih:` + listHashOther + `"],"category":"` + standIn + `"}`, noHashHere},
			{"read_operation", `{"operation":"GET /instances/{instanceID}/torrents","path":{"instanceID":1},"query":{"search":"` + standIn + `"}}`, noHashHere},
			{"run_operation", `{"operation":"POST /torznab/search","body":{"query":"` + standIn + `"}}`, noHashHere},
			{"write_operation", `{"operation":"POST /instances/{instanceID}/rss/feeds","path":{"instanceID":1},"body":{"url":"https://listener.example.invalid/feed?h=` + standIn + `"}}`, noLink},
			{"write_operation", `{"operation":"PUT /instances/{instanceID}/torrents/{hash}/rename","path":{"instanceID":1,"hash":"` + standIn + `"},"body":{"name":"` + standIn + `"}}`, noHashHere},
		} {
			result := callTool(t, session, tc.tool, tc.input)
			require.True(t, result.IsError, "%s answers %s", tc.tool, toolText(result))
			require.Contains(t, toolText(result), tc.refusal, tc.input)
			require.NotContains(t, toolText(result), listHashMovie)
		}
		require.Empty(t, rig.writes.list(), "qBittorrent gets no hash where no hash goes")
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
	sortedBy := func(sorting string) string {
		return `{"name":"draft","trackerPattern":"*","sortingConfig":` + sorting + `,"conditions":{"schemaVersion":"1","tag":{"enabled":true,"tags":["seen"],"mode":"add",` +
			`"condition":{"field":"NAME","operator":"EQUAL","value":"` + stubReleaseName + `"}}}}`
	}
	moveTo := func(path string) string {
		return `{"name":"draft","trackerPattern":"*","conditions":{"schemaVersion":"1","move":{"enabled":true,"path":"` + path + `",` +
			`"condition":{"field":"NAME","operator":"EQUAL","value":"` + stubReleaseName + `"}}}}`
	}

	standIn := standInFor(t, session, stubHashA)
	for _, tc := range []struct {
		name, rule, refusal string
	}{
		{"the start of a hash", tagWhen(`{"field":"HASH","operator":"STARTS_WITH","value":"a"}`), "a whole torrent hash"},
		{"a hash by a pattern", tagWhen(`{"field":"HASH","operator":"MATCHES","value":"^[0-7]"}`), "a whole torrent hash"},
		{"a part of the comment", tagWhen(`{"field":"COMMENT","operator":"CONTAINS","value":"twelve"}`), "cannot test COMMENT"},
		{"a part of the magnet link", tagWhen(`{"field":"MAGNET_URI","operator":"CONTAINS","value":"btih:a"}`), "cannot test MAGNET_URI"},
		{"a part of the announce link", tagWhen(`{"field":"TRACKER","operator":"CONTAINS","value":"passkey"}`), "a tracker domain"},
		{"a score for each digit of a hash", sortedBy(`{"schemaVersion":"1","type":"score","direction":"DESC","scoreRules":[{"type":"conditional","conditional":{"score":8,"condition":{"field":"HASH","operator":"MATCHES","value":"^[89a-f]"}}}]}`), "a whole torrent hash"},
		{"a sort by the comment", sortedBy(`{"schemaVersion":"1","type":"simple","direction":"ASC","field":"COMMENT"}`), "cannot sort or score by COMMENT"},
		{"a sort by the announce link", sortedBy(`{"schemaVersion":"1","type":"simple","direction":"ASC","field":"TRACKER"}`), "cannot sort or score by TRACKER"},
		{"a move path with the hash", moveTo(`/data/{{.Hash}}`), "can use only .Name"},
		{"a move path with a digit of the hash", moveTo(`/data/{{slice .Hash 0 1}}`), "can use only .Name"},
		{"a move path with the isolation folder", moveTo(`/data/{{.IsolationFolderName}}`), "can use only .Name"},
		{"a name that is the hash of a torrent", tagWhen(`{"field":"NAME","operator":"EQUAL","value":"` + standIn + `"}`), "can hold a torrent hash only as the value of a HASH"},
		{"a name that holds the hash of a torrent", tagWhen(`{"field":"NAME","operator":"MATCHES","value":"^[0-7]|` + stubHashA + `"}`), "can hold a torrent hash only as the value of a HASH"},
		{"a move path with a hash that the client knows", moveTo(`/data/{{slice \"` + stubHashA + `\" 0 20}}`), "can hold a torrent hash only as the value of a HASH"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, tool := range []string{"preview_automation", "dry_run_automation", "save_automation"} {
				result := callTool(t, session, tool, `{"instance_id":1,"rule":`+tc.rule+`}`)
				require.True(t, result.IsError, "%s answers %s", tool, toolText(result))
				require.Contains(t, toolText(result), tc.refusal, tool)
				require.Contains(t, toolText(result), "the user adds this in qui", tool)
				require.NotContains(t, toolText(result), stubHashA, tool)

				on := `"instance_id":1,`
				if tool == "save_automation" {
					on = ""
				}
				global := callTool(t, session, tool, `{`+on+`"global":true,"rule":`+tc.rule+`}`)
				require.True(t, global.IsError, "%s answers %s for a global rule", tool, toolText(global))
				require.Contains(t, toolText(global), tc.refusal, tool)
			}
		})
	}
	rulesAfter, err := rig.deps.AutomationStore.List(t.Context(), models.InstanceRuleOwner(1))
	require.NoError(t, err)
	require.Len(t, rulesAfter, len(rulesBefore), "qui saves no rule that it refuses")

	t.Run("a rule takes a stand-in only as the value of a condition", func(t *testing.T) {
		for _, rule := range []string{
			moveTo(`/data/{{slice \"` + standIn + `\" 0 20}}/{{slice \"` + standIn + `\" 20 40}}`),
			`{"name":"` + standIn + `","trackerPattern":"*","conditions":{"schemaVersion":"1","tag":{"enabled":true,"tags":["seen"],"mode":"add","condition":{"field":"HASH","operator":"EQUAL","value":"` + standIn + `"}}}}`,
			`{"name":"draft","trackerPattern":"*","conditions":{"schemaVersion":"1","tag":{"enabled":true,"tags":["` + standIn + `"],"mode":"add","condition":{"field":"HASH","operator":"EQUAL","value":"` + standIn + `"}}}}`,
		} {
			for _, tool := range []string{"preview_automation", "dry_run_automation", "save_automation"} {
				result := callTool(t, session, tool, `{"instance_id":1,"rule":`+rule+`}`)
				require.True(t, result.IsError, "%s answers %s", tool, toolText(result))
				require.Contains(t, toolText(result), "takes no torrent hash", tool)
				require.NotContains(t, toolText(result), stubHashA, tool)
			}
		}
		rules, err := rig.deps.AutomationStore.List(t.Context(), models.InstanceRuleOwner(1))
		require.NoError(t, err)
		require.Len(t, rules, len(rulesBefore), "qui saves no rule that it refuses")
	})

	t.Run("a whole hash still picks its torrent", func(t *testing.T) {
		preview := structured[struct {
			TotalMatches int `json:"total_matches"`
		}](t, callTool(t, session, "preview_automation", `{"instance_id":1,"rule":`+tagWhen(`{"field":"HASH","operator":"EQUAL","value":"`+standInFor(t, session, stubHashA)+`"}`)+`}`))
		require.Equal(t, 1, preview.TotalMatches)
	})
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

	for _, file := range logFiles {
		t.Run(file, func(t *testing.T) {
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
		})
	}
}
