// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/v2"
	"net/http"
	"strconv"
	"strings"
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
			legacy := globalRule("Legacy", `"speedLimits":{"enabled":true,"uploadKiB":100}`)
			rig.createRule(t, globalRules, key, legacy)
			first, err := rig.instances.Get(t.Context(), id)
			require.NoError(t, err)
			is := `{"field":"INSTANCE","operator":"EQUAL","instances":[{"key":"` + first.SelectionKey + `"}]}`
			for _, rule := range []string{withConditionalScore(legacy, is), globalRule("Pause", `"pause":{"enabled":true,"condition":`+is+`}`)} {
				status, body = rig.sendBody(t, http.MethodPost, globalRules, key, nil, rule)
				require.Equal(t, http.StatusBadRequest, status, body)
				require.Contains(t, body, "off")
			}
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

func withConditionalScore(rule, condition string) string {
	return rule[:len(rule)-1] + `,"sortingConfig":{"schemaVersion":"1","type":"score","direction":"DESC","scoreRules":[{"type":"conditional","conditional":{"score":5,"condition":` + condition + `}}]}}`
}

func TestGlobalInstanceConditions(t *testing.T) {
	rig := newSelectionRig(t, true)
	key := rig.key(t, models.AllPermissions()...)
	id := rig.addInstance(t, "First")
	second := rig.addInstance(t, "Second")
	first, err := rig.instances.Get(t.Context(), id)
	require.NoError(t, err)
	is := `{"field":"INSTANCE","operator":"EQUAL","instances":[{"key":"` + first.SelectionKey + `"}]}`
	isNot := strings.Replace(is, "EQUAL", "NOT_EQUAL", 1)
	ratio := `{"field":"RATIO","operator":"GREATER_THAN","value":"2"}`
	tag := func(condition string) string {
		return globalRule("Tag", `"tag":{"enabled":true,"tags":["seen"],"mode":"full","condition":`+condition+`}`)
	}
	rule := withConditionalScore(tag(`{"operator":"OR","negate":true,"conditions":[`+isNot+`,`+ratio+`]}`), isNot)
	ruleID := rig.createRule(t, globalRules, key, rule)
	check := func(rule string) string {
		t.Helper()
		status, body := rig.sendBody(t, http.MethodPost, globalRules+"/check", key, nil, rule)
		require.Equal(t, http.StatusOK, status, body)
		return body
	}
	require.JSONEq(t, `{"willNotRunOn":[],"tagRemovalRiskOn":[{"instanceId":`+strconv.Itoa(second)+`,"instanceName":"Second"}]}`, check(rule))
	require.JSONEq(t, `{"willNotRunOn":[]}`, check(tag(`{"operator":"OR","conditions":[`+is+`,`+ratio+`]}`)))
	require.JSONEq(t, `{"willNotRunOn":[]}`, check(strings.Replace(rule, `"full"`, `"add"`, 1)))
	_, err = rig.instances.Update(t.Context(), id, "Cinema", "http://127.0.0.1:1", "admin", "", nil, nil, nil)
	require.NoError(t, err)
	_, err = rig.instances.SetActiveState(t.Context(), id, false)
	require.NoError(t, err)
	read := func() string {
		t.Helper()
		status, body := rig.send(t, http.MethodGet, globalRules, key, nil)
		require.Equal(t, http.StatusOK, status, body)
		return body
	}
	var rules []models.Automation
	require.NoError(t, json.Unmarshal([]byte(read()), &rules))
	require.Len(t, rules, 1)
	want := []models.InstanceReference{{Key: first.SelectionKey, Name: "Cinema"}}
	tree := rules[0].Conditions.TagActions()[0].Condition
	require.True(t, tree.Negate)
	require.Equal(t, want, tree.Conditions[0].Instances)
	score := rules[0].SortingConfig.ScoreRules[0].Conditional
	require.Equal(t, models.OperatorNotEqual, score.Condition.Operator)
	require.Equal(t, want, score.Condition.Instances)
	require.NotContains(t, check(rule), "missing")
	require.NoError(t, rig.instances.Delete(t.Context(), id))
	replacement := rig.addInstance(t, "Cinema")
	_, err = rig.authDB.ExecContext(t.Context(), "UPDATE instances SET id = ? WHERE id = ?", id, replacement)
	require.NoError(t, err)
	body := read()
	require.Contains(t, body, `"missing":true`)
	require.Contains(t, body, first.SelectionKey)
	require.Contains(t, check(rule), first.SelectionKey)
	path := globalRules + "/" + strconv.Itoa(ruleID)
	disabled := `{"enabled":false,` + rule[1:]
	status, body := rig.sendBody(t, http.MethodPut, path, key, nil, strings.ReplaceAll(disabled, first.SelectionKey, "invented"))
	require.Equal(t, http.StatusBadRequest, status, body)
	status, body = rig.sendBody(t, http.MethodPut, path, key, nil, disabled)
	require.Equal(t, http.StatusOK, status, body)
	require.Contains(t, body, `"name":"First"`)
	conditions, scoring := jsonField(t, body, "conditions"), jsonField(t, body, "sortingConfig")
	duplicate := `{"name":"Tag copy","enabled":false,"trackerPattern":"*","conditions":` + conditions + `,"sortingConfig":` + scoring + `}`
	invented := strings.ReplaceAll(scoring, first.SelectionKey, "invented")
	status, body = rig.sendBody(t, http.MethodPost, globalRules, key, nil, strings.Replace(duplicate, scoring, invented, 1))
	require.Equal(t, http.StatusBadRequest, status, body)
	status, body = rig.sendBody(t, http.MethodPost, globalRules, key, nil, strings.Replace(duplicate, `"enabled":false`, `"enabled":true`, 1))
	require.Equal(t, http.StatusBadRequest, status, body)
	status, body = rig.sendBody(t, http.MethodPost, globalRules, key, nil, strings.ReplaceAll(duplicate, "First", "Forged"))
	require.Equal(t, http.StatusCreated, status, body)
	require.Equal(t, "false", jsonField(t, body, "enabled"))
	require.JSONEq(t, conditions, jsonField(t, body, "conditions"))
	require.JSONEq(t, scoring, jsonField(t, body, "sortingConfig"))
	status, body = rig.sendBody(t, http.MethodPost, path+"/apply", key, nil, "")
	require.Equal(t, http.StatusServiceUnavailable, status, body)
	require.Contains(t, body, first.SelectionKey)
	for _, route := range []string{"/preview", "/dry-run"} {
		status, body = rig.sendBody(t, http.MethodPost, globalRules+route+"?instanceId="+strconv.Itoa(second), key, nil, withConditionalScore(tag(ratio), isNot))
		require.Equal(t, http.StatusBadRequest, status, body)
		require.Contains(t, body, first.SelectionKey)
	}
}

func TestGlobalInstanceConditionValidation(t *testing.T) {
	rig := newSelectionRig(t, true)
	key := rig.key(t, models.AllPermissions()...)
	id := rig.addInstance(t, "First")
	first, err := rig.instances.Get(t.Context(), id)
	require.NoError(t, err)
	is := `{"field":"INSTANCE","operator":"EQUAL","instances":[{"key":"` + first.SelectionKey + `"}]}`
	ratio := `{"field":"RATIO","operator":"GREATER_THAN","value":"2"}`
	del := func(condition string) string {
		return globalRule("Delete", `"delete":{"enabled":true,"mode":"delete","condition":`+condition+`}`)
	}
	for _, test := range []struct {
		condition string
		allowed   bool
	}{
		{is, false},
		{`{"operator":"OR","conditions":[` + is + `,` + ratio + `]}`, false},
		{`{"operator":"AND","conditions":[` + is + `,` + ratio + `]}`, true},
		{`{"operator":"AND","negate":true,"conditions":[` + is + `,` + ratio + `]}`, false},
		{`{"operator":"OR","negate":true,"conditions":[` + is + `,` + ratio + `]}`, true},
		{`{"operator":"OR","conditions":[` + ratio + `,{"operator":"AND","negate":true,"conditions":[` + is + `,` + ratio + `]}]}`, false},
	} {
		status, body := rig.sendBody(t, http.MethodPost, globalRules, key, nil, withConditionalScore(del(test.condition), ratio))
		if test.allowed {
			require.Equal(t, http.StatusCreated, status, body)
		} else {
			require.Equal(t, http.StatusBadRequest, status, body)
			require.Contains(t, body, "torrent")
		}
	}
	for _, condition := range []string{
		`{"field":"INSTANCE","operator":"EQUAL","instances":[]}`,
		strings.Replace(is, "EQUAL", "CONTAINS", 1),
		strings.Replace(is, `"key"`, `"typo"`, 1),
		strings.Replace(is, "INSTANCE", "CATEGORY", 1),
		strings.Replace(is, first.SelectionKey, "missing", 1),
	} {
		status, body := rig.sendBody(t, http.MethodPost, globalRules, key, nil, withConditionalScore(del(ratio), condition))
		require.Equal(t, http.StatusBadRequest, status, body)
	}
	for _, rule := range []string{withConditionalScore(del(ratio), is), globalRule("Pause", `"pause":{"enabled":true,"condition":`+is+`}`)} {
		status, body := rig.sendBody(t, http.MethodPost, "/api/instances/"+strconv.Itoa(id)+"/automations", key, nil, rule)
		require.Equal(t, http.StatusBadRequest, status, body)
		require.Contains(t, body, "Global")
	}
}

func TestGlobalImportUsesDestinationKeys(t *testing.T) {
	source, dest := newSelectionRig(t, true), newSelectionRig(t, true)
	from := source.addInstance(t, "Cinema")
	other := dest.addInstance(t, "Library")
	to := dest.addInstance(t, "Cinema")
	require.Equal(t, from, other)
	old, err := source.instances.Get(t.Context(), from)
	require.NoError(t, err)
	local, err := dest.instances.Get(t.Context(), to)
	require.NoError(t, err)
	key := dest.key(t, models.AllPermissions()...)
	ref := `{"key":"` + old.SelectionKey + `","name":"Cinema"}`
	condition := `{"field":"INSTANCE","operator":"EQUAL","instances":[` + ref + `]}`
	file := withConditionalScore(selectedRule(`{"mode":"only","instances":[`+ref+`]}`, false), condition)
	status, body := dest.sendBody(t, http.MethodPost, globalRules, key, nil, file)
	require.Equal(t, http.StatusBadRequest, status, body)
	require.Contains(t, body, old.SelectionKey)

	mapped := strings.ReplaceAll(file, old.SelectionKey, local.SelectionKey)
	dest.createRule(t, globalRules, key, mapped)
	status, body = dest.send(t, http.MethodGet, globalRules, key, nil)
	require.Equal(t, http.StatusOK, status, body)
	var rules []struct {
		models.Automation
		Skips []automations.InstanceSkip `json:"willNotRunOn"`
	}
	require.NoError(t, json.Unmarshal([]byte(body), &rules))
	require.Len(t, rules, 1)
	saved := rules[0]
	require.False(t, saved.Enabled)
	require.Equal(t, models.SelectOnly, saved.InstanceSelection.Mode)
	want := []models.InstanceReference{{Key: local.SelectionKey, Name: "Cinema"}}
	require.Equal(t, want, saved.InstanceSelection.Instances)
	require.Equal(t, want, saved.SortingConfig.ScoreRules[0].Conditional.Condition.Instances)
	require.Equal(t, []automations.InstanceSkip{{InstanceID: other, InstanceName: "Library", Excluded: true}}, saved.Skips)
}
