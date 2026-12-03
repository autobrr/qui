// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	_ "embed"
	"errors"
	"net/url"
	"slices"
	"strconv"

	"github.com/google/jsonschema-go/jsonschema"
)

//go:embed automation_reference_global.md
var globalRulesReference string

const (
	routeListGlobalAutomations   = "GET /automations/global"
	routeCreateGlobalAutomation  = "POST /automations/global"
	routeUpdateGlobalAutomation  = "PUT /automations/global/{ruleID}"
	routePreviewGlobalAutomation = "POST /automations/global/preview"
	routeDryRunGlobalAutomation  = "POST /automations/global/dry-run"
)

var (
	errInstanceAndGlobal = errors.New("give instance_id or global, not both")
	errInstanceOrGlobal  = errors.New("give instance_id, from list_instances, or global for the Global rules")
)

type ruleRoutes struct {
	list, create, update string
}

var (
	instanceRuleRoutes = ruleRoutes{list: routeListAutomations, create: routeCreateAutomation, update: routeUpdateAutomation}
	globalRuleRoutes   = ruleRoutes{list: routeListGlobalAutomations, create: routeCreateGlobalAutomation, update: routeUpdateGlobalAutomation}
)

type ruleOwner struct {
	ruleRoutes

	path pathValues
	name string
}

func (c toolCaller) ruleOwner(instanceID int, global bool) (ruleOwner, error) {
	switch {
	case global && instanceID != 0:
		return ruleOwner{}, errInstanceAndGlobal
	case global:
		return ruleOwner{ruleRoutes: globalRuleRoutes, path: pathValues{}, name: "Global"}, nil
	case instanceID == 0 && c.workflowSharing:
		return ruleOwner{}, errInstanceOrGlobal
	}
	id := strconv.Itoa(instanceID)
	return ruleOwner{ruleRoutes: instanceRuleRoutes, path: pathValues{"instanceID": id}, name: "instance " + id}, nil
}

func draftRequest(instanceID int, global bool, instanceRoute, globalRoute string, body []byte) (string, request) {
	if global {
		return globalRoute, request{query: url.Values{"instanceId": {strconv.Itoa(instanceID)}}, body: body}
	}
	return instanceRoute, request{path: pathValues{"instanceID": strconv.Itoa(instanceID)}, body: body}
}

type inputSchemas struct {
	instance, global *jsonschema.Schema
}

func (s inputSchemas) offered(workflowSharing bool) *jsonschema.Schema {
	if workflowSharing {
		return s.global
	}
	return s.instance
}

func splitGlobal(in *jsonschema.Schema, instanceOptional bool) inputSchemas {
	instance := in.CloneSchemas()
	delete(instance.Properties, "global")
	instance.PropertyOrder = slices.DeleteFunc(slices.Clone(instance.PropertyOrder), func(name string) bool { return name == "global" })
	if instanceOptional {
		in.Required = slices.DeleteFunc(slices.Clone(in.Required), func(name string) bool { return name == "instance_id" })
	}
	return inputSchemas{instance: instance, global: in}
}

func withGlobal(workflowSharing bool, instanceOnly, global string) string {
	if workflowSharing {
		return instanceOnly + " " + global
	}
	return instanceOnly
}

type instanceSkip struct {
	InstanceID   int    `json:"instanceId"`
	InstanceName string `json:"instanceName"`
	Field        string `json:"field" jsonschema:"the condition field or the key that needs what the instance lacks"`
	Requires     string `json:"requires" jsonschema:"what the instance lacks, such as a newer qBittorrent or local filesystem access"`
}
