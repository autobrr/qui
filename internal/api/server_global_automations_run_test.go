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

	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
)

var newGlobalRoutes = []struct{ method, path string }{
	{http.MethodPut, globalRules + "/order"},
	{http.MethodPost, globalRules + "/1/apply"},
	{http.MethodPost, globalRules + "/preview?instanceId=1"},
	{http.MethodPost, globalRules + "/dry-run?instanceId=1"},
	{http.MethodPost, globalRules + "/check"},
	{http.MethodPost, globalRules + "/move"},
}

type globalRuleLine struct {
	ID        int    `json:"id"`
	Name      string `json:"name"`
	Enabled   bool   `json:"enabled"`
	SortOrder int    `json:"sortOrder"`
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
	rig := newInstanceLimitRig(t)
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

	t.Run("a score by hardlink signature", func(t *testing.T) {
		body := `{"name":"Scored","trackerPattern":"*","conditions":{"schemaVersion":"1",` + pause + `},` +
			`"sortingConfig":{"schemaVersion":"1","type":"score","direction":"DESC","scoreRules":[{"type":"conditional","conditional":{"score":1,` +
			`"condition":{"field":"IS_GROUPED","operator":"EQUAL","value":"true","groupId":"hardlink_signature"}}}]}}`
		id := rig.createRule(t, rulesOf(first), key, body)
		status, answer := rig.sendBody(t, http.MethodPost, globalRules+"/move", key, nil, `{"instanceId":`+strconv.Itoa(first)+`,"ruleId":`+strconv.Itoa(id)+`}`)
		require.Equal(t, http.StatusBadRequest, status, answer)
		require.JSONEq(t, `{"error":"A Global rule cannot group by hardlink signature yet, because it needs local filesystem access on every instance"}`, answer)
	})

	for _, tc := range []struct{ name, action, refusal string }{
		{"Export", `"exportToInstance":{"enabled":true,"targetInstanceId":` + strconv.Itoa(second) + `,"savePath":"/data"}`,
			"A Global rule cannot use Export to instance, because that action names one instance"},
		{"Transfer", `"transferToInstance":{"enabled":true,"targetInstanceId":` + strconv.Itoa(second) + `}`,
			"A Global rule cannot use Transfer to instance, because that action names one instance"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			id := rig.createRule(t, rulesOf(first), key, globalRule(tc.name, tc.action))
			status, body := rig.sendBody(t, http.MethodPost, globalRules+"/move", key, nil, `{"instanceId":`+strconv.Itoa(first)+`,"ruleId":`+strconv.Itoa(id)+`}`)
			require.Equal(t, http.StatusBadRequest, status, body)
			require.JSONEq(t, `{"error":"`+tc.refusal+`"}`, body)
		})
	}
}

func jsonField(t *testing.T, body, key string) string {
	t.Helper()
	var fields map[string]jsontext.Value
	require.NoError(t, json.Unmarshal([]byte(body), &fields))
	return string(fields[key])
}

func TestAGlobalRuleSavesWhatSomeInstanceCannotRun(t *testing.T) {
	rig := newInstanceLimitRig(t)
	key := rig.key(t, models.AllPermissions()...)
	freeSpace := `"delete":{"enabled":true,"mode":"deleteWithFiles","condition":{"field":"FREE_SPACE","operator":"LESS_THAN","value":"100"}}`
	for _, tc := range []struct{ name, conditions, extra string }{
		{"a field that needs Local Filesystem Access", `"pause":{"enabled":true,"condition":{"field":"HARDLINK_SCOPE","operator":"EQUAL","value":"none"}}`, ""},
		{"a field that needs filesystem access", `"pause":{"enabled":true,"condition":{"field":"HAS_MISSING_FILES","operator":"EQUAL","value":"true"}}`, ""},
		{"includeHardlinks", `"delete":{"enabled":true,"mode":"deleteWithFilesIncludeCrossSeeds","includeHardlinks":true,"condition":{"field":"RATIO","operator":"GREATER_THAN","value":"1"}}`, ""},
		{"a free space source that reads a path", freeSpace, `,"freeSpaceSource":{"type":"path","path":"/data"}`},
		{"a free space source that reads an allowance", freeSpace, `,"freeSpaceSource":{"type":"allowance","path":"/data","allowanceBytes":1000}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := `{"name":"` + tc.name + `","trackerPattern":"*","conditions":{"schemaVersion":"1",` + tc.conditions + `}` + tc.extra + `}`
			status, answer := rig.sendBody(t, http.MethodPost, globalRules, key, nil, body)
			require.Equal(t, http.StatusCreated, status, answer)
		})
	}

	status, answer := rig.sendBody(t, http.MethodPost, globalRules, key, nil,
		`{"name":"relative","trackerPattern":"*","conditions":{"schemaVersion":"1",`+freeSpace+`},"freeSpaceSource":{"type":"path","path":"data"}}`)
	require.Equal(t, http.StatusBadRequest, status, answer)
	require.JSONEq(t, `{"error":"Free space path must be an absolute path (start with /)"}`, answer)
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

func TestNewGlobalRoutesRefuseALimitedKey(t *testing.T) {
	rig := newInstanceLimitRig(t)
	limited := rig.limitedKey(t, rig.addInstance(t, "first"))
	for _, route := range newGlobalRoutes {
		status, body := rig.send(t, route.method, route.path, limited, nil)
		require.Equal(t, http.StatusForbidden, status, "%s %s: %s", route.method, route.path, body)
		require.Equal(t, spansInstancesBody, body)
	}
}

func TestNewGlobalRoutesAnswer404WithTheFeatureOff(t *testing.T) {
	rig := newPermissionRig(t, func(deps *Dependencies) {
		deps.Experimental = experimental.New([]string{string(experimental.ProblemReports), string(experimental.MCP)})
	})
	key := rig.key(t, models.AllPermissions()...)
	for _, route := range newGlobalRoutes {
		status, body := rig.send(t, route.method, route.path, key, nil)
		require.Equal(t, http.StatusNotFound, status, "%s %s: %s", route.method, route.path, body)
	}
}
