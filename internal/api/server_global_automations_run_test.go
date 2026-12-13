// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/automations"
)

type globalRuleLine struct {
	ID        int                        `json:"id"`
	Name      string                     `json:"name"`
	Enabled   bool                       `json:"enabled"`
	SortOrder int                        `json:"sortOrder"`
	Skips     []automations.InstanceSkip `json:"willNotRunOn"`
}

func (rig *instanceLimitRig) createRule(t *testing.T, path, key, body string) int {
	t.Helper()
	status, answer := rig.sendBody(t, http.MethodPost, path, key, nil, body)
	require.Equal(t, http.StatusCreated, status, answer)
	var rule globalRuleLine
	require.NoError(t, json.Unmarshal([]byte(answer), &rule))
	return rule.ID
}

func (rig *instanceLimitRig) globalList(t *testing.T, key string) []globalRuleLine {
	t.Helper()
	status, body := rig.send(t, http.MethodGet, globalRules, key, nil)
	require.Equal(t, http.StatusOK, status, body)
	var rules []globalRuleLine
	require.NoError(t, json.Unmarshal([]byte(body), &rules))
	return rules
}

func TestGlobalRulesReorder(t *testing.T) {
	rig := newInstanceLimitRig(t)
	key := rig.key(t, models.AllPermissions()...)
	pause := `"pause":{"enabled":true,"condition":{"field":"RATIO","operator":"GREATER_THAN","value":"1"}}`
	first := rig.createRule(t, globalRules, key, globalRule("First", pause))
	second := rig.createRule(t, globalRules, key, globalRule("Second", pause))

	status, body := rig.sendBody(t, http.MethodPut, globalRules+"/order", key, nil, `{"orderedIds":[`+strconv.Itoa(second)+`,`+strconv.Itoa(first)+`]}`)
	require.Equal(t, http.StatusNoContent, status, body)

	rules := rig.globalList(t, key)
	require.Equal(t, []string{"Second", "First"}, []string{rules[0].Name, rules[1].Name})
}

func TestMoveToGlobal(t *testing.T) {
	rig := newSelectionRig(t, true)
	first, second := rig.addInstance(t, "first"), rig.addInstance(t, "second")
	key := rig.key(t, models.AllPermissions()...)
	pause := `"pause":{"enabled":true,"condition":{"field":"RATIO","operator":"GREATER_THAN","value":"1"}}`
	rulesOf := func(instance int) string { return "/api/instances/" + strconv.Itoa(instance) + "/automations" }

	rig.createRule(t, globalRules, key, globalRule("Clean up", pause))
	rig.createRule(t, globalRules, key, globalRule("clean UP (imported)", pause))
	moving := rig.createRule(t, rulesOf(first), key, globalRule("Clean Up", pause))
	sameName := rig.createRule(t, rulesOf(second), key, globalRule("CLEAN UP", pause))

	status, body := rig.sendBody(t, http.MethodPost, globalRules+"/move", key, nil, `{"instanceId":`+strconv.Itoa(first)+`,"ruleId":`+strconv.Itoa(moving)+`}`)
	require.Equal(t, http.StatusOK, status, body)
	require.JSONEq(t, `[{"id":`+strconv.Itoa(sameName)+`,"instanceId":`+strconv.Itoa(second)+`,"name":"CLEAN UP"}]`, jsonField(t, body, "sameNameRules"))

	source, err := rig.instances.Get(t.Context(), first)
	require.NoError(t, err)
	movedRule := jsonField(t, body, "rule")
	require.JSONEq(t, `{"mode":"only","instances":[{"key":"`+source.SelectionKey+`","name":"first"}]}`, jsonField(t, movedRule, "instanceSelection"))
	require.JSONEq(t, `{"enabled":true,"condition":{"field":"RATIO","operator":"GREATER_THAN","value":"1"}}`, jsonField(t, jsonField(t, movedRule, "conditions"), "pause"))

	rules := rig.globalList(t, key)
	require.Len(t, rules, 3)
	moved := rules[2]
	require.Equal(t, moving, moved.ID, "the rule keeps its ID and goes to the end of the Global order")
	require.Equal(t, "Clean Up (imported 2)", moved.Name)
	require.False(t, moved.Enabled, "a moved rule is turned off")

	status, body = rig.send(t, http.MethodGet, rulesOf(first), key, nil)
	require.Equal(t, http.StatusOK, status, body)
	require.JSONEq(t, `[]`, body)

	status, _ = rig.sendBody(t, http.MethodPost, globalRules+"/move", key, nil, `{"instanceId":`+strconv.Itoa(first)+`,"ruleId":`+strconv.Itoa(moving)+`}`)
	require.Equal(t, http.StatusNotFound, status, "a Global rule is not an instance rule")

	require.Equal(t, []automations.InstanceSkip{{InstanceID: second, InstanceName: "second", Excluded: true}}, moved.Skips)
	path := globalRules + "/" + strconv.Itoa(moving)
	status, body = rig.sendBody(t, http.MethodPut, path, key, nil, `{"instanceSelection":{"mode":"all"},`+globalRule(moved.Name, pause)[1:])
	require.Equal(t, http.StatusOK, status, body)
	require.Empty(t, rig.globalList(t, key)[2].Skips)
	status, body = rig.send(t, http.MethodGet, rulesOf(second), key, nil)
	require.Equal(t, http.StatusOK, status, body)
	require.Contains(t, body, `"name":"CLEAN UP"`)

	t.Run("a score by hardlink signature", func(t *testing.T) {
		body := `{"name":"Scored","trackerPattern":"*","conditions":{"schemaVersion":"1",` + pause + `},` +
			`"sortingConfig":{"schemaVersion":"1","type":"score","direction":"DESC","scoreRules":[{"type":"conditional","conditional":{"score":1,` +
			`"condition":{"field":"IS_GROUPED","operator":"EQUAL","value":"true","groupId":"hardlink_signature"}}}]}}`
		id := rig.createRule(t, rulesOf(first), key, body)
		status, answer := rig.sendBody(t, http.MethodPost, globalRules+"/move", key, nil, `{"instanceId":`+strconv.Itoa(first)+`,"ruleId":`+strconv.Itoa(id)+`}`)
		require.Equal(t, http.StatusBadRequest, status, answer)
		require.JSONEq(t, `{"error":"A Global rule cannot group by hardlink signature yet, because it needs local filesystem access on every instance"}`, answer)
	})
}

func TestMoveToGlobalWithoutInstanceSelection(t *testing.T) {
	rig := newSelectionRig(t, false)
	first := rig.addInstance(t, "first")
	key := rig.key(t, models.AllPermissions()...)
	id := rig.createRule(t, "/api/instances/"+strconv.Itoa(first)+"/automations", key, globalRule("Pause", `"pause":{"enabled":true}`))
	status, body := rig.sendBody(t, http.MethodPost, globalRules+"/move", key, nil, `{"instanceId":`+strconv.Itoa(first)+`,"ruleId":`+strconv.Itoa(id)+`}`)
	require.Equal(t, http.StatusOK, status, body)
	require.Empty(t, jsonField(t, jsonField(t, body, "rule"), "instanceSelection"))
}

func jsonField(t *testing.T, body, key string) string {
	t.Helper()
	var fields map[string]jsontext.Value
	require.NoError(t, json.Unmarshal([]byte(body), &fields))
	return string(fields[key])
}

func TestGlobalRunRoutesNeedAnInstance(t *testing.T) {
	rig := newInstanceLimitRig(t)
	key := rig.key(t, models.AllPermissions()...)
	rule := globalRule("Pause", `"pause":{"enabled":true,"condition":{"field":"RATIO","operator":"GREATER_THAN","value":"1"}}`)
	for _, path := range []string{"/preview", "/dry-run"} {
		status, body := rig.sendBody(t, http.MethodPost, globalRules+path, key, nil, rule)
		require.Equal(t, http.StatusBadRequest, status, body)
		status, body = rig.sendBody(t, http.MethodPost, globalRules+path+"?instanceId=999", key, nil, rule)
		require.Equal(t, http.StatusNotFound, status, body)
		require.JSONEq(t, `{"error":"Instance not found"}`, body)
	}
}
