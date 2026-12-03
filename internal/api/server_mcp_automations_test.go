// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/jsontext"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
)

const mcpPreviewRule = `{"name":"draft","trackerPattern":"*","conditions":{"schemaVersion":"1","tag":{"enabled":true,"tags":["seen"],"mode":"add",` +
	`"condition":{"field":"NAME","operator":"EQUAL","value":"` + stubReleaseName + `"}}}}`

func TestMCPAutomationReferenceIsTheGeneratedReference(t *testing.T) {
	want, err := os.ReadFile(filepath.Join("..", "..", "documentation", "docs", "_partials", "_automations-json-reference.mdx"))
	require.NoError(t, err)
	reference := func(rig *permissionRig) string {
		session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaAutomations, Level: models.LevelRead}))
		result := callTool(t, session, "get_automation_reference", mcpToolInputs["get_automation_reference"])
		text := structured[struct {
			Reference string `json:"reference"`
		}](t, result).Reference
		require.Equal(t, text, toolText(result))
		return text
	}

	off := newPermissionRig(t, func(deps *Dependencies) {
		deps.Experimental = experimental.New([]string{string(experimental.MCP)})
	})
	require.Equal(t, string(want), reference(off))

	withGlobal := reference(newPermissionRig(t))
	require.True(t, strings.HasPrefix(withGlobal, string(want)))
	globalPart := strings.TrimPrefix(withGlobal, string(want))
	for _, rule := range []string{"## Global rules", "An instance rule beats a Global rule", "`exportToInstance` or `transferToInstance`", "`willNotRunOn`"} {
		require.Contains(t, globalPart, rule)
	}
}

func TestMCPListAutomations(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, rig.key(t, readPermissions()...))

	listed := structured[struct {
		Rules []struct {
			ID         int            `json:"id"`
			Name       string         `json:"name"`
			Enabled    bool           `json:"enabled"`
			Conditions jsontext.Value `json:"conditions"`
		} `json:"rules"`
	}](t, callTool(t, session, "list_automations", mcpToolInputs["list_automations"]))
	require.Len(t, listed.Rules, 1)
	require.Equal(t, "unregistered", listed.Rules[0].Name)
	require.True(t, listed.Rules[0].Enabled)
	require.Contains(t, string(listed.Rules[0].Conditions), `"IS_UNREGISTERED"`)
}

func TestListAutomationsOfAnInstanceWithoutRulesGivesAnEmptyList(t *testing.T) {
	rig := newSecretsRig(t)
	rules, err := rig.deps.AutomationStore.List(t.Context(), models.InstanceRuleOwner(1))
	require.NoError(t, err)
	for _, rule := range rules {
		require.NoError(t, rig.deps.AutomationStore.Delete(t.Context(), models.InstanceRuleOwner(1), rule.ID))
	}
	key := rig.key(t, readPermissions()...)

	status, body := rig.send(t, http.MethodGet, "/api/instances/1/automations", key, nil)
	require.Equal(t, http.StatusOK, status)
	require.JSONEq(t, `[]`, body)
	result := callTool(t, rig.mcpClient(t, key), "list_automations", mcpToolInputs["list_automations"])
	require.JSONEq(t, `{"rules":[]}`, toolText(result))
}

type mcpActivityAnswer struct {
	Activity []struct {
		Hash      string `json:"hash"`
		Action    string `json:"action"`
		Outcome   string `json:"outcome"`
		RuleName  string `json:"rule_name"`
		CreatedAt int64  `json:"created_at"`
	} `json:"activity"`
	More bool `json:"more"`
}

func TestMCPListAutomationActivity(t *testing.T) {
	rig := newSecretsRig(t)
	for _, hash := range []string{stubHashB, stubHashC} {
		require.NoError(t, rig.deps.AutomationActivityStore.Create(t.Context(), &models.AutomationActivity{
			InstanceID: 1, Hash: hash, Action: models.ActivityActionPaused, Outcome: models.ActivityOutcomeSuccess,
		}, nil))
	}
	session := rig.mcpClient(t, rig.key(t, readPermissions()...))

	all := structured[mcpActivityAnswer](t, callTool(t, session, "list_automation_activity", mcpToolInputs["list_automation_activity"]))
	require.False(t, all.More)
	paused := 0
	deleted := false
	for _, entry := range all.Activity {
		require.InDelta(t, time.Now().Unix(), entry.CreatedAt, 60, "created_at is in Unix seconds")
		switch entry.Action {
		case string(models.ActivityActionPaused):
			paused++
		case string(models.ActivityActionDeletedCondition):
			deleted = entry.Hash == stubHashA && entry.RuleName == "unregistered" && entry.Outcome == string(models.ActivityOutcomeSuccess)
		}
	}
	require.Equal(t, 2, paused)
	require.True(t, deleted, "the delete of the rule is in the activity: %+v", all.Activity)

	limited := structured[mcpActivityAnswer](t, callTool(t, session, "list_automation_activity", `{"instance_id":1,"limit":1}`))
	require.True(t, limited.More)
	require.Equal(t, all.Activity[:1], limited.Activity)
}

func TestMCPPreviewAutomation(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, rig.key(t, readPermissions()...))
	rulesBefore, err := rig.deps.AutomationStore.List(t.Context(), models.InstanceRuleOwner(1))
	require.NoError(t, err)
	activityBefore, err := rig.deps.AutomationActivityStore.ListByInstance(t.Context(), 1, 1000)
	require.NoError(t, err)

	preview := structured[struct {
		TotalMatches int `json:"total_matches"`
		Torrents     []struct {
			Hash string `json:"hash"`
			Name string `json:"name"`
		} `json:"torrents"`
	}](t, callTool(t, session, "preview_automation", mcpToolInputs["preview_automation"]))
	require.Equal(t, 1, preview.TotalMatches)
	require.Len(t, preview.Torrents, 1)
	require.Equal(t, stubHashA, preview.Torrents[0].Hash)
	require.Equal(t, stubReleaseName, preview.Torrents[0].Name)

	rulesAfter, err := rig.deps.AutomationStore.List(t.Context(), models.InstanceRuleOwner(1))
	require.NoError(t, err)
	require.Len(t, rulesAfter, len(rulesBefore), "a preview saves no rule")
	activityAfter, err := rig.deps.AutomationActivityStore.ListByInstance(t.Context(), 1, 1000)
	require.NoError(t, err)
	require.Len(t, activityAfter, len(activityBefore), "a preview records no activity")

	result := callTool(t, session, "preview_automation", `{"instance_id":1,"rule":"tag everything"}`)
	require.True(t, result.IsError, "a rule that is not an object: %s", toolText(result))
}
