// Copyright (c) 2026, s0up and the autobrr contributors.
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
	"github.com/autobrr/qui/internal/services/automations"
)

func newSelectionRig(t *testing.T, on bool) *instanceLimitRig {
	t.Helper()
	rig := newPermissionRig(t, func(deps *Dependencies) {
		if on {
			deps.Experimental = experimental.New([]string{"globalRuleInstances"})
		} else {
			deps.Experimental = experimental.New(nil)
		}
		cfg := automations.DefaultConfig()
		cfg.InstanceSelection = deps.Experimental.Enabled(experimental.GlobalRuleInstances)
		deps.AutomationService = automations.NewService(cfg, deps.InstanceStore, deps.AutomationStore, deps.AutomationActivityStore, nil, deps.SyncManager, nil, nil, nil, nil)
	})
	return &instanceLimitRig{permissionRig: rig, instances: rig.deps.InstanceStore}
}

func selectedRule(selection string, enabled bool) string {
	return `{"instanceSelection":` + selection + `,"enabled":` + strconv.FormatBool(enabled) + `,"name":"Tag","trackerPattern":"*","conditions":{"schemaVersion":"1","tag":{"enabled":true,"tags":["seen"],"mode":"full","condition":{"field":"RATIO","operator":"GREATER_THAN","value":"1"}}}}`
}

func TestGlobalSelectionRoutes(t *testing.T) {
	rig := newSelectionRig(t, true)
	key := rig.key(t, models.AllPermissions()...)
	first, second := rig.addInstance(t, "First"), rig.addInstance(t, "Second")
	status, body := rig.send(t, http.MethodGet, globalRules+"/instances", key, nil)
	require.Equal(t, http.StatusOK, status, body)
	var choices []struct {
		Key string `json:"key"`
		ID  int    `json:"instanceId"`
	}
	require.NoError(t, json.Unmarshal([]byte(body), &choices))
	require.Len(t, choices, 2)
	require.Equal(t, first, choices[0].ID)
	require.NotEmpty(t, choices[0].Key)
	status, _ = rig.send(t, http.MethodGet, globalRules+"/instances", rig.limitedKey(t, first), nil)
	require.Equal(t, http.StatusForbidden, status)
	only := `{"mode":"only","instances":[{"key":"` + choices[0].Key + `"}]}`
	rule := selectedRule(only, true)
	id := rig.createRule(t, globalRules, key, rule)
	path := globalRules + "/" + strconv.Itoa(id)
	for _, route := range []string{"/preview", "/dry-run"} {
		status, body = rig.sendBody(t, http.MethodPost, globalRules+route+"?instanceId="+strconv.Itoa(second), key, nil, rule)
		require.Equal(t, http.StatusBadRequest, status, body)
		require.Contains(t, body, "excluded")
	}
	status, body = rig.sendBody(t, http.MethodPost, globalRules+"/check", key, nil, rule)
	require.Equal(t, http.StatusOK, status, body)
	require.Contains(t, body, `"excluded":true`)
	require.Contains(t, body, `"instanceName":"Second"`)
	require.NotContains(t, body, "First")
	_, err := rig.instances.Update(t.Context(), first, "Cinema", "http://127.0.0.1:1", "admin", "", nil, nil, nil)
	require.NoError(t, err)
	read := func() models.InstanceReference {
		t.Helper()
		status, body := rig.send(t, http.MethodGet, globalRules, key, nil)
		require.Equal(t, http.StatusOK, status, body)
		var rules []struct {
			Selection models.InstanceSelection `json:"instanceSelection"`
		}
		require.NoError(t, json.Unmarshal([]byte(body), &rules))
		require.Len(t, rules, 1)
		require.Equal(t, models.SelectOnly, rules[0].Selection.Mode)
		require.Len(t, rules[0].Selection.Instances, 1)
		return rules[0].Selection.Instances[0]
	}
	require.Equal(t, models.InstanceReference{Key: choices[0].Key, Name: "Cinema"}, read())
	require.NoError(t, rig.instances.Delete(t.Context(), first))
	replacement := rig.addInstance(t, "Cinema")
	_, err = rig.authDB.ExecContext(t.Context(), "UPDATE instances SET id = ? WHERE id = ?", first, replacement)
	require.NoError(t, err)
	missing := read()
	require.True(t, missing.Missing)
	require.Equal(t, choices[0].Key, missing.Key)
	require.Equal(t, "Cinema", missing.Name)
	status, body = rig.sendBody(t, http.MethodPost, path+"/apply", key, nil, "")
	require.Equal(t, http.StatusAccepted, status, body)
	var result struct {
		Instances []automations.InstanceRun `json:"instances"`
	}
	require.NoError(t, json.Unmarshal([]byte(body), &result))
	require.Len(t, result.Instances, 2)
	for _, run := range result.Instances {
		require.Equal(t, automations.InstanceExcluded, run.Status)
	}
	status, body = rig.sendBody(t, http.MethodPut, path, key, nil, rule)
	require.Equal(t, http.StatusBadRequest, status, body)
	status, body = rig.sendBody(t, http.MethodPut, path, key, nil, selectedRule(only, false))
	require.Equal(t, http.StatusOK, status, body)
	copySelection := jsonField(t, body, "instanceSelection")
	status, body = rig.sendBody(t, http.MethodPost, globalRules, key, nil, selectedRule(copySelection, false))
	require.Equal(t, http.StatusCreated, status, body)
	require.Equal(t, "false", jsonField(t, body, "enabled"))
	require.JSONEq(t, copySelection, jsonField(t, body, "instanceSelection"))
	status, body = rig.sendBody(t, http.MethodPost, globalRules, key, nil, selectedRule(`{"mode":"only","instances":[{"key":"made-up","missing":true}]}`, false))
	require.Equal(t, http.StatusBadRequest, status, body)
	empty := `{"mode":"only","instances":[]}`
	status, body = rig.sendBody(t, http.MethodPut, path, key, nil, selectedRule(empty, false))
	require.Equal(t, http.StatusOK, status, body)
	require.JSONEq(t, empty, jsonField(t, body, "instanceSelection"))
	status, body = rig.sendBody(t, http.MethodPut, path, key, nil, globalRule("Legacy", `"speedLimits":{"enabled":true,"uploadKiB":50}`))
	require.Equal(t, http.StatusBadRequest, status, body)
	status, body = rig.sendBody(t, http.MethodPut, path, key, nil, selectedRule(`{"mode":"all"}`, true))
	require.Equal(t, http.StatusOK, status, body)
	require.Empty(t, jsonField(t, body, "instanceSelection"))
}

func TestGlobalSelectionRefusals(t *testing.T) {
	for _, on := range []bool{false, true} {
		rig := newSelectionRig(t, on)
		key := rig.key(t, models.AllPermissions()...)
		id := rig.addInstance(t, "First")
		if !on {
			status, _ := rig.send(t, http.MethodGet, globalRules+"/instances", key, nil)
			require.Equal(t, http.StatusNotFound, status)
			status, body := rig.sendBody(t, http.MethodPost, globalRules, key, nil, selectedRule(`{"mode":"except","instances":[]}`, false))
			require.Equal(t, http.StatusBadRequest, status, body)
			rig.createRule(t, globalRules, key, globalRule("Legacy", `"speedLimits":{"enabled":true,"uploadKiB":100}`))
			continue
		}
		for _, sel := range []string{`null`, `{"mode":"only"}`, `{"mode":"only","instances":[]}`, `{"mode":"all","typo":1}`, `{"mode":"all","instances":[{"key":"a"}]}`, `{"mode":"except","instances":[{"key":"unknown"}]}`, `{"mode":"only","instances":[{"key":"a"},{"key":"a"}]}`} {
			status, body := rig.sendBody(t, http.MethodPost, globalRules, key, nil, selectedRule(sel, true))
			require.Equal(t, http.StatusBadRequest, status, "%s: %s", sel, body)
		}
		status, body := rig.sendBody(t, http.MethodPost, "/api/instances/"+strconv.Itoa(id)+"/automations", key, nil, selectedRule(`{"mode":"all"}`, true))
		require.Equal(t, http.StatusBadRequest, status, body)
	}
}

func TestGlobalRuleCanBeDisabledAfterReturningToAll(t *testing.T) {
	rig := newSelectionRig(t, false)
	key := rig.key(t, models.AllPermissions()...)
	id := rig.createRule(t, globalRules, key, globalRule("Legacy", `"speedLimits":{"enabled":true,"uploadKiB":50}`))
	store := rig.deps.AutomationStore
	rule, err := store.Get(t.Context(), models.GlobalRuleOwner(), id)
	require.NoError(t, err)
	rule.InstanceSelection = models.InstanceSelection{Mode: models.SelectAll}
	_, err = store.Update(t.Context(), rule)
	require.NoError(t, err)
	status, body := rig.sendBody(t, http.MethodPut, globalRules+"/"+strconv.Itoa(id), key, nil, `{"name":"Legacy","enabled":false,"trackerPattern":"*","conditions":{"schemaVersion":"1","speedLimits":{"enabled":true,"uploadKiB":50}}}`)
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, "false", jsonField(t, body, "enabled"))
}

func TestNewInstanceJoinsAllAndAllExcept(t *testing.T) {
	rig := newSelectionRig(t, true)
	key := rig.key(t, models.AllPermissions()...)
	first, second := rig.addInstance(t, "First"), rig.addInstance(t, "Second")
	instance, err := rig.instances.Get(t.Context(), first)
	require.NoError(t, err)
	for _, mode := range []string{"only", "except"} {
		rig.createRule(t, globalRules, key, selectedRule(`{"mode":"`+mode+`","instances":[{"key":"`+instance.SelectionKey+`"}]}`, true))
	}
	rig.createRule(t, globalRules, key, globalRule("Legacy", `"speedLimits":{"enabled":true,"uploadKiB":50}`))
	third := rig.addInstance(t, "Third")
	status, body := rig.send(t, http.MethodGet, globalRules, key, nil)
	require.Equal(t, http.StatusOK, status, body)
	var rules []struct {
		Skips []automations.InstanceSkip `json:"willNotRunOn"`
	}
	require.NoError(t, json.Unmarshal([]byte(body), &rules))
	require.Len(t, rules, 3)
	require.Equal(t, []automations.InstanceSkip{{InstanceID: second, InstanceName: "Second", Excluded: true}, {InstanceID: third, InstanceName: "Third", Excluded: true}}, rules[0].Skips)
	require.Equal(t, []automations.InstanceSkip{{InstanceID: first, InstanceName: "First", Excluded: true}}, rules[1].Skips)
	require.Empty(t, rules[2].Skips)
}
