// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/v2"
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
)

const globalRules = "/api/automations/global"

func globalRule(name, conditions string) string {
	return `{"name":"` + name + `","trackerPattern":"*","conditions":{"schemaVersion":"1",` + conditions + `}}`
}

func TestGlobalRuleRoutes(t *testing.T) {
	rig := newInstanceLimitRig(t)
	instance := rig.addInstance(t, "first")
	key := rig.key(t, models.AllPermissions()...)

	status, body := rig.sendBody(t, http.MethodPost, globalRules, key, nil, globalRule("Slow everything", `"speedLimits":{"enabled":true,"uploadKiB":100}`))
	require.Equal(t, http.StatusCreated, status, body)
	var created map[string]any
	require.NoError(t, json.Unmarshal([]byte(body), &created))
	require.NotContains(t, created, "instanceId", "a Global rule has no instance")
	id := strconv.Itoa(int(created["id"].(float64)))

	status, body = rig.sendBody(t, http.MethodPut, globalRules+"/"+id, key, nil, globalRule("Slow everything more", `"speedLimits":{"enabled":true,"uploadKiB":50}`))
	require.Equal(t, http.StatusOK, status, body)

	status, body = rig.send(t, http.MethodGet, globalRules, key, nil)
	require.Equal(t, http.StatusOK, status, body)
	var listed []map[string]any
	require.NoError(t, json.Unmarshal([]byte(body), &listed))
	require.Len(t, listed, 1)
	require.Equal(t, "Slow everything more", listed[0]["name"])

	instanceRules := "/api/instances/" + strconv.Itoa(instance) + "/automations"
	status, body = rig.send(t, http.MethodGet, instanceRules, key, nil)
	require.Equal(t, http.StatusOK, status, body)
	require.JSONEq(t, `[]`, body, "the list of an instance holds no Global rule")
	for _, tc := range []struct{ method, path, body string }{
		{http.MethodPut, instanceRules + "/" + id, globalRule("moved", `"pause":{"enabled":true}`)},
		{http.MethodDelete, instanceRules + "/" + id, "{}"},
		{http.MethodPost, instanceRules + "/" + id + "/apply", "{}"},
	} {
		status, body = rig.sendBody(t, tc.method, tc.path, key, nil, tc.body)
		require.Equal(t, http.StatusNotFound, status, "%s %s: %s", tc.method, tc.path, body)
	}

	status, body = rig.send(t, http.MethodDelete, globalRules+"/"+id, key, nil)
	require.Equal(t, http.StatusNoContent, status, body)
	status, _ = rig.send(t, http.MethodDelete, globalRules+"/"+id, key, nil)
	require.Equal(t, http.StatusNotFound, status)
	status, body = rig.send(t, http.MethodGet, globalRules, key, nil)
	require.Equal(t, http.StatusOK, status, body)
	require.JSONEq(t, `[]`, body)

	limited := rig.limitedKey(t, instance)
	for _, method := range []string{http.MethodGet, http.MethodPost} {
		status, body = rig.send(t, method, globalRules, limited, nil)
		require.Equal(t, http.StatusForbidden, status, body)
		require.Equal(t, spansInstancesBody, body)
	}
}

func TestGlobalRuleRefusesWhatNeedsOneInstance(t *testing.T) {
	rig := newInstanceLimitRig(t)
	target := rig.addInstance(t, "target")
	key := rig.key(t, models.AllPermissions()...)
	unmatched := `"condition":{"field":"RATIO","operator":"GREATER_THAN","value":"1"}`

	for _, tc := range []struct {
		name, conditions, extra, refusal string
	}{
		{"Export to instance", `"exportToInstance":{"enabled":true,"targetInstanceId":` + strconv.Itoa(target) + `,"savePath":"/data"}`, "",
			"A Global rule cannot use Export to instance, because that action names one instance"},
		{"Transfer to instance", `"transferToInstance":{"enabled":true,"targetInstanceId":` + strconv.Itoa(target) + `}`, "",
			"A Global rule cannot use Transfer to instance, because that action names one instance"},
		{"a field that needs Local Filesystem Access", `"pause":{"enabled":true,"condition":{"field":"HARDLINK_SCOPE","operator":"EQUAL","value":"none"}}`, "",
			"A Global rule cannot use HARDLINK_SCOPE yet, because it needs local filesystem access on every instance"},
		{"a field that needs filesystem access", `"pause":{"enabled":true,"condition":{"field":"HAS_MISSING_FILES","operator":"EQUAL","value":"true"}}`, "",
			"A Global rule cannot use HAS_MISSING_FILES yet, because it needs filesystem access on every instance"},
		{"includeHardlinks", `"delete":{"enabled":true,"mode":"deleteWithFilesIncludeCrossSeeds","includeHardlinks":true,` + unmatched + `}`, "",
			"A Global rule cannot use includeHardlinks yet, because it needs local filesystem access on every instance"},
		{"a group by hardlink signature", `"pause":{"enabled":true,"condition":{"field":"IS_GROUPED","operator":"EQUAL","value":"false","groupId":"hardlink_signature"}}`, "",
			"A Global rule cannot group by hardlink signature yet, because it needs local filesystem access on every instance"},
		{"a free space source that reads a path", `"delete":{"enabled":true,"mode":"deleteWithFiles","condition":{"field":"FREE_SPACE","operator":"LESS_THAN","value":"100"}}`,
			`,"freeSpaceSource":{"type":"path","path":"/data"}`,
			"A Global rule cannot use the path free space source yet, because it needs filesystem access on every instance"},
		{"a free space source that reads an allowance", `"delete":{"enabled":true,"mode":"deleteWithFiles","condition":{"field":"FREE_SPACE","operator":"LESS_THAN","value":"100"}}`,
			`,"freeSpaceSource":{"type":"allowance","path":"/data","allowanceBytes":1000}`,
			"A Global rule cannot use the allowance free space source yet, because it needs filesystem access on every instance"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := `{"name":"` + tc.name + `","trackerPattern":"*","conditions":{"schemaVersion":"1",` + tc.conditions + `}` + tc.extra + `}`
			status, answer := rig.sendBody(t, http.MethodPost, globalRules, key, nil, body)
			require.Equal(t, http.StatusBadRequest, status, answer)
			require.JSONEq(t, `{"error":"`+tc.refusal+`"}`, answer)
		})
	}

	t.Run("a program that does not exist", func(t *testing.T) {
		status, answer := rig.sendBody(t, http.MethodPost, globalRules, key, nil,
			globalRule("Missing program", `"externalProgram":{"enabled":true,"programId":999}`))
		require.Equal(t, http.StatusBadRequest, status, answer)
		require.JSONEq(t, `{"error":"Referenced external program does not exist"}`, answer)
	})

	t.Run("a field that needs a newer qBittorrent saves, and the run skips it where it cannot run", func(t *testing.T) {
		status, answer := rig.sendBody(t, http.MethodPost, globalRules, key, nil,
			globalRule("Unregistered", `"delete":{"enabled":true,"mode":"delete","condition":{"field":"IS_UNREGISTERED","operator":"EQUAL","value":"true"}}`))
		require.Equal(t, http.StatusCreated, status, answer)
	})
}

func TestGlobalRuleRoutesAnswer404WithTheFeatureOff(t *testing.T) {
	rig := newPermissionRig(t, func(deps *Dependencies) {
		deps.Experimental = experimental.New([]string{string(experimental.ProblemReports), string(experimental.MCP)})
	})
	key := rig.key(t, models.AllPermissions()...)
	for _, tc := range []struct{ method, path string }{
		{http.MethodGet, globalRules},
		{http.MethodPost, globalRules},
		{http.MethodPut, globalRules + "/1"},
		{http.MethodDelete, globalRules + "/1"},
	} {
		status, body := rig.send(t, tc.method, tc.path, key, nil)
		require.Equal(t, http.StatusNotFound, status, "%s %s: %s", tc.method, tc.path, body)
	}
}
