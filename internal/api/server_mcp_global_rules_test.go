// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/v2"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

var mcpGlobalRuleTools = []string{"dry_run_automation", "list_automations", "preview_automation", "save_automation"}

func storedGlobalRules(t *testing.T, rig *secretsRig) []*models.Automation {
	t.Helper()
	rules, err := rig.deps.AutomationStore.List(t.Context(), models.GlobalRuleOwner())
	require.NoError(t, err)
	return rules
}

func createGlobalRule(t *testing.T, rig *secretsRig, rule string) int {
	t.Helper()
	status, body := rig.sendBody(t, http.MethodPost, "/api/automations/global", rig.key(t, models.AllPermissions()...), nil, rule)
	require.Equal(t, http.StatusCreated, status, body)
	var created struct {
		ID int `json:"id"`
	}
	require.NoError(t, json.Unmarshal([]byte(body), &created))
	return created.ID
}

func liveDraft(name string) string {
	return strings.Replace(mcpPreviewRule, `{"name":"draft",`, `{"name":"`+name+`","enabled":true,"dryRun":false,`, 1)
}

func listedTools(t *testing.T, session *mcp.ClientSession) string {
	t.Helper()
	listed, err := session.ListTools(t.Context(), nil)
	require.NoError(t, err)
	raw, err := json.Marshal(listed.Tools)
	require.NoError(t, err)
	return string(raw)
}

type mcpInputSchema struct {
	Properties map[string]any `json:"properties"`
	Required   []string       `json:"required"`
}

func inputSchemas(t *testing.T, session *mcp.ClientSession) map[string]mcpInputSchema {
	t.Helper()
	listed, err := session.ListTools(t.Context(), nil)
	require.NoError(t, err)
	schemas := map[string]mcpInputSchema{}
	for _, tool := range listed.Tools {
		raw, err := json.Marshal(tool.InputSchema)
		require.NoError(t, err)
		var schema mcpInputSchema
		require.NoError(t, json.Unmarshal(raw, &schema))
		schemas[tool.Name] = schema
	}
	return schemas
}

func TestMCPSaveAutomationSavesAGlobalRuleAsADryRun(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, newUsedAPIKey(t, rig.authDB, "claude desktop", []models.Permission{{Area: models.AreaAutomations, Level: models.LevelWrite}}, nil))

	var saved mcpSaveAnswer
	lines := changeLines(t, func() {
		saved = structured[mcpSaveAnswer](t, callTool(t, session, "save_automation", `{"global":true,"rule":`+liveDraft("global draft")+`}`))
	})
	require.Len(t, lines, 1)
	require.Contains(t, lines[0], `"operation":"POST /automations/global"`)
	require.NotContains(t, lines[0], `"instance"`)
	require.True(t, saved.Rule.DryRun, "the input asked for a live rule")
	require.Contains(t, saved.Next, "switch it live in qui")
	stored, err := rig.deps.AutomationStore.Get(t.Context(), models.GlobalRuleOwner(), saved.Rule.ID)
	require.NoError(t, err)
	require.Equal(t, "global draft", stored.Name)
	require.True(t, stored.Enabled)
	require.True(t, stored.DryRun)

	liveID := createGlobalRule(t, rig, liveDraft("live global"))
	edited := structured[mcpSaveAnswer](t, callTool(t, session, "save_automation",
		`{"global":true,"rule_id":`+strconv.Itoa(liveID)+`,"rule":{"name":"live global, edited","dryRun":false}}`))
	require.True(t, edited.NoLongerLive)
	require.Contains(t, edited.Next, "no longer live")
	stored, err = rig.deps.AutomationStore.Get(t.Context(), models.GlobalRuleOwner(), liveID)
	require.NoError(t, err)
	require.Equal(t, "live global, edited", stored.Name)
	require.True(t, stored.Enabled)
	require.True(t, stored.DryRun)

	result := callTool(t, session, "save_automation", `{"global":true,"rule_id":`+strconv.Itoa(liveRule(t, rig).ID)+`,"rule":{"name":"none"}}`)
	require.True(t, result.IsError)
	require.Contains(t, toolText(result), "Global has no rule", "an instance rule is no Global rule")
}

func TestMCPSaveAutomationRefusesAGlobalRuleThatRunsAnExternalProgram(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaAutomations, Level: models.LevelWrite}))
	program := externalProgramRule(t, rig)
	globalID := createGlobalRule(t, rig, mcpPreviewRule)
	before := storedGlobalRules(t, rig)

	for name, input := range map[string]string{
		"a new rule": `{"global":true,"rule":` + program + `}`,
		"an edit":    `{"global":true,"rule_id":` + strconv.Itoa(globalID) + `,"rule":` + program + `}`,
	} {
		lines := changeLines(t, func() {
			result := callTool(t, session, "save_automation", input)
			require.True(t, result.IsError, "%s: %s", name, toolText(result))
			require.True(t, strings.HasSuffix(toolText(result), "do this in qui"), "%s: %s", name, toolText(result))
		})
		require.Empty(t, lines, name)
	}
	require.Equal(t, before, storedGlobalRules(t, rig), "nothing is saved")
}

func TestMCPListPreviewAndDryRunAGlobalRule(t *testing.T) {
	rig := newSecretsRig(t)
	other, err := rig.deps.InstanceStore.Create(t.Context(), "other", "http://127.0.0.1:1", "admin", "secret", nil, nil, false, nil)
	require.NoError(t, err)
	hardlinkRule := `{"name":"hardlinks","trackerPattern":"*","conditions":{"schemaVersion":"1","tag":{"enabled":true,"tags":["linked"],"mode":"add",` +
		`"condition":{"field":"HARDLINK_SCOPE","operator":"EQUAL","value":"none"}}}}`
	createGlobalRule(t, rig, hardlinkRule)
	session := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))

	listed := structured[struct {
		Rules []struct {
			Name         string `json:"name"`
			WillNotRunOn []struct {
				InstanceID int    `json:"instanceId"`
				Field      string `json:"field"`
			} `json:"willNotRunOn"`
		} `json:"rules"`
	}](t, callTool(t, session, "list_automations", `{"global":true}`))
	require.Len(t, listed.Rules, 1)
	require.Equal(t, "hardlinks", listed.Rules[0].Name)
	require.Len(t, listed.Rules[0].WillNotRunOn, 1)
	require.Equal(t, other.ID, listed.Rules[0].WillNotRunOn[0].InstanceID)
	require.Equal(t, "HARDLINK_SCOPE", listed.Rules[0].WillNotRunOn[0].Field)

	preview := structured[struct {
		TotalMatches int `json:"total_matches"`
	}](t, callTool(t, session, "preview_automation", `{"instance_id":1,"global":true,"rule":`+mcpPreviewRule+`}`))
	require.Equal(t, 1, preview.TotalMatches)

	run := structured[struct {
		Activity []struct {
			Outcome string `json:"outcome"`
		} `json:"activity"`
	}](t, callTool(t, session, "dry_run_automation", `{"instance_id":1,"global":true,"rule":`+mcpPreviewRule+`}`))
	require.NotEmpty(t, run.Activity)
	for _, entry := range run.Activity {
		require.Equal(t, string(models.ActivityOutcomeDryRun), entry.Outcome)
	}

	exportRule := `{"name":"export","trackerPattern":"*","conditions":{"schemaVersion":"1","exportToInstance":{"enabled":true,"targetInstanceId":` + strconv.Itoa(other.ID) + `,` +
		`"condition":{"field":"NAME","operator":"EQUAL","value":"` + stubReleaseName + `"}}}}`
	result := callTool(t, session, "dry_run_automation", `{"instance_id":1,"global":true,"rule":`+exportRule+`}`)
	require.True(t, result.IsError, "a Global rule cannot export to one instance: %s", toolText(result))

	for input, want := range map[string]string{
		`{"instance_id":1,"global":true}`: "not both",
		`{}`:                              "or global",
	} {
		result := callTool(t, session, "list_automations", input)
		require.True(t, result.IsError, input)
		require.Contains(t, toolText(result), want, input)
	}
	require.Len(t, storedGlobalRules(t, rig), 1, "a preview and a Dry run save no rule")
}

func TestMCPGlobalRulesStayOutOfReachOfAKeyWithAnInstanceLimit(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, newUsedAPIKey(t, rig.authDB, "limited", models.AllPermissions(), []int{1}))
	names := toolNames(t, session)
	for _, tool := range mcpGlobalRuleTools {
		require.Contains(t, names, tool)
	}

	for tool, input := range map[string]string{
		"list_automations":   `{"global":true}`,
		"save_automation":    `{"global":true,"rule":` + mcpPreviewRule + `}`,
		"preview_automation": `{"instance_id":1,"global":true,"rule":` + mcpPreviewRule + `}`,
		"dry_run_automation": `{"instance_id":1,"global":true,"rule":` + mcpPreviewRule + `}`,
	} {
		result := callTool(t, session, tool, input)
		require.True(t, result.IsError, tool)
		require.Contains(t, toolText(result), "qui answered 403", tool)
	}
	require.Empty(t, storedGlobalRules(t, rig))

	result := callTool(t, session, "list_automations", mcpToolInputs["list_automations"])
	require.False(t, result.IsError, "the instance of the key: %s", toolText(result))
}

func TestMCPToolsOfferGlobal(t *testing.T) {
	rig := newPermissionRig(t)
	session := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))
	schemas := inputSchemas(t, session)
	for _, tool := range mcpGlobalRuleTools {
		require.Contains(t, schemas[tool].Properties, "global", tool)
		drafts := tool == "preview_automation" || tool == "dry_run_automation"
		require.Equal(t, drafts, slices.Contains(schemas[tool].Required, "instance_id"), "%s needs an instance only to run a draft", tool)
	}
	require.Contains(t, listedTools(t, session), "willNotRunOn")
}

func TestMCPGlobalSelectionSurvivesListing(t *testing.T) {
	rig := newSecretsRig(t)
	instance, err := rig.deps.InstanceStore.Get(t.Context(), 1)
	require.NoError(t, err)
	createGlobalRule(t, rig, `{"enabled":false,"instanceSelection":{"mode":"except","instances":[{"key":"`+instance.SelectionKey+`"}]},`+mcpPreviewRule[1:])
	session := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))
	listed := structured[struct {
		Rules []map[string]any `json:"rules"`
	}](t, callTool(t, session, "list_automations", `{"global":true}`))
	require.Len(t, listed.Rules, 1)
	raw, err := json.Marshal(listed.Rules[0])
	require.NoError(t, err)
	require.Contains(t, string(raw), `"excluded":true`)
	for _, tool := range []string{"preview_automation", "dry_run_automation"} {
		result := callTool(t, session, tool, `{"instance_id":1,"global":true,"rule":`+string(raw)+`}`)
		require.True(t, result.IsError)
		require.Contains(t, toolText(result), "excluded")
	}
}
