// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"strconv"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

type mcpSaveAnswer struct {
	Rule struct {
		ID      int    `json:"id"`
		Name    string `json:"name"`
		Enabled bool   `json:"enabled"`
		DryRun  bool   `json:"dryRun"`
	} `json:"rule"`
	NoLongerLive bool   `json:"no_longer_live"`
	Next         string `json:"next"`
}

func storedRules(t *testing.T, rig *secretsRig) []*models.Automation {
	t.Helper()
	rules, err := rig.deps.AutomationStore.List(t.Context(), models.InstanceRuleOwner(1))
	require.NoError(t, err)
	return rules
}

func liveRule(t *testing.T, rig *secretsRig) *models.Automation {
	t.Helper()
	for _, rule := range storedRules(t, rig) {
		if rule.Name == "unregistered" {
			require.True(t, rule.Enabled && !rule.DryRun, "the rig's rule is live")
			return rule
		}
	}
	t.Fatal("the rig has no rule named unregistered")
	return nil
}

func externalProgramRule(t *testing.T, rig *secretsRig) string {
	t.Helper()
	program, err := rig.deps.ExternalProgramStore.Create(t.Context(), &models.ExternalProgramCreate{Name: "notify", Path: "/usr/bin/true", Enabled: true})
	require.NoError(t, err)
	return `{"name":"run it","trackerPattern":"*","conditions":{"schemaVersion":"1","externalProgram":{"enabled":true,"programId":` + strconv.Itoa(program.ID) + `,` +
		`"condition":{"field":"NAME","operator":"EQUAL","value":"` + stubReleaseName + `"}}}}`
}

func TestMCPDryRunAutomationSavesNoRuleAndChangesNoTorrent(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaAutomations, Level: models.LevelRun}))
	rulesBefore := storedRules(t, rig)

	for _, rule := range []string{mcpPreviewRule, externalProgramRule(t, rig)} {
		run := structured[struct {
			Activity []struct {
				Action  string `json:"action"`
				Outcome string `json:"outcome"`
			} `json:"activity"`
		}](t, callTool(t, session, "dry_run_automation", `{"instance_id":1,"rule":`+rule+`}`))
		require.NotEmpty(t, run.Activity, rule)
		for _, entry := range run.Activity {
			require.NotEqual(t, string(models.ActivityActionDryRunNoMatch), entry.Action, "the rule matches a torrent: %s", rule)
			require.Equal(t, string(models.ActivityOutcomeDryRun), entry.Outcome, "the run only records what the rule would do: %+v", entry)
		}
	}

	require.Len(t, storedRules(t, rig), len(rulesBefore), "a Dry run saves no rule")
	result := callTool(t, session, "dry_run_automation", `{"instance_id":1,"rule":"tag everything"}`)
	require.True(t, result.IsError, toolText(result))
}

func TestMCPSaveAutomationSavesEveryRuleAsADryRun(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, newUsedAPIKey(t, rig.authDB, "claude desktop", []models.Permission{{Area: models.AreaAutomations, Level: models.LevelWrite}}, nil))
	draft := strings.Replace(mcpPreviewRule, `{"name":"draft",`, `{"name":"draft","enabled":true,"dryRun":false,`, 1)

	var saved mcpSaveAnswer
	lines := changeLines(t, func() {
		saved = structured[mcpSaveAnswer](t, callTool(t, session, "save_automation", `{"instance_id":1,"rule":`+draft+`}`))
	})
	require.Len(t, lines, 1)
	for _, field := range []string{`"level":"info"`, `"apiKey":"claude desktop"`, `"tool":"save_automation"`, `"operation":"POST /instances/{instanceID}/automations"`, `"instance":"1"`} {
		require.Contains(t, lines[0], field)
	}
	require.True(t, saved.Rule.DryRun, "the input asked for a live rule")
	require.False(t, saved.NoLongerLive)
	require.Contains(t, saved.Next, "switch it live in qui")
	stored, err := rig.deps.AutomationStore.Get(t.Context(), models.InstanceRuleOwner(1), saved.Rule.ID)
	require.NoError(t, err)
	require.Equal(t, "draft", stored.Name)
	require.True(t, stored.Enabled)
	require.True(t, stored.DryRun)
}

func TestMCPSaveAutomationTurnsAnEditOfALiveRuleIntoADryRun(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaAutomations, Level: models.LevelWrite}))
	live := liveRule(t, rig)

	var saved mcpSaveAnswer
	lines := changeLines(t, func() {
		saved = structured[mcpSaveAnswer](t, callTool(t, session, "save_automation",
			`{"instance_id":1,"rule_id":`+strconv.Itoa(live.ID)+`,"rule":{"name":"unregistered, edited","dryRun":false}}`))
	})
	require.Len(t, lines, 1)
	require.Contains(t, lines[0], `"operation":"PUT /instances/{instanceID}/automations/{ruleID}"`)
	require.True(t, saved.NoLongerLive)
	require.Contains(t, saved.Next, "no longer live")
	require.Contains(t, saved.Next, "switches it live in qui")

	stored, err := rig.deps.AutomationStore.Get(t.Context(), models.InstanceRuleOwner(1), live.ID)
	require.NoError(t, err)
	require.Equal(t, "unregistered, edited", stored.Name)
	require.True(t, stored.DryRun)
	require.True(t, stored.Enabled)
	require.Equal(t, live.SortOrder, stored.SortOrder, "an edit keeps each key that it leaves out")
	require.Equal(t, live.Conditions, stored.Conditions, "an edit keeps the conditions that it leaves out")

	again := structured[mcpSaveAnswer](t, callTool(t, session, "save_automation",
		`{"instance_id":1,"rule_id":`+strconv.Itoa(live.ID)+`,"rule":{"name":"unregistered"}}`))
	require.False(t, again.NoLongerLive, "the rule was a Dry run before this edit")
	require.Contains(t, again.Next, "switch it live in qui")

	result := callTool(t, session, "save_automation", `{"instance_id":1,"rule_id":999,"rule":{"name":"none"}}`)
	require.True(t, result.IsError)
	require.Contains(t, toolText(result), "has no rule 999")
}

func TestMCPSaveAutomationRefusesARuleThatRunsAnExternalProgram(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaAutomations, Level: models.LevelWrite}))
	program := externalProgramRule(t, rig)
	live := liveRule(t, rig)
	before := storedRules(t, rig)

	for name, input := range map[string]string{
		"a new rule":                         `{"instance_id":1,"rule":` + program + `}`,
		"an edit":                            `{"instance_id":1,"rule_id":` + strconv.Itoa(live.ID) + `,"rule":` + program + `}`,
		"an action that names enabled twice": `{"instance_id":1,"rule":` + strings.Replace(program, `"enabled":true`, `"enabled":false,"enabled":true`, 1) + `}`,
	} {
		lines := changeLines(t, func() {
			result := callTool(t, session, "save_automation", input)
			require.True(t, result.IsError, "%s: %s", name, toolText(result))
			if name == "a new rule" || name == "an edit" {
				require.True(t, strings.HasSuffix(toolText(result), "do this in qui"), "%s: %s", name, toolText(result))
			}
		})
		require.Empty(t, lines, name)
	}
	require.Equal(t, before, storedRules(t, rig), "nothing is saved")
}

func TestMCPWriteAutomationPrompt(t *testing.T) {
	rig := newPermissionRig(t)

	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaAutomations, Level: models.LevelWrite}))
	listed, err := session.ListPrompts(t.Context(), nil)
	require.NoError(t, err)
	require.Len(t, listed.Prompts, 1)
	require.Equal(t, "write_automation", listed.Prompts[0].Name)

	prompt, err := session.GetPrompt(t.Context(), &mcp.GetPromptParams{Name: "write_automation"})
	require.NoError(t, err)
	require.Len(t, prompt.Messages, 1)
	text, ok := prompt.Messages[0].Content.(*mcp.TextContent)
	require.True(t, ok)
	for _, step := range []string{"get_automation_reference", "list_automations", "preview_automation", "dry_run_automation", "save_automation", "switch it live in qui"} {
		require.Contains(t, text.Text, step)
	}

	readOnly := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaAutomations, Level: models.LevelRead}))
	_, err = readOnly.GetPrompt(t.Context(), &mcp.GetPromptParams{Name: "write_automation"})
	require.Error(t, err, "a key without Automations: write gets no prompt that saves a rule")
}
