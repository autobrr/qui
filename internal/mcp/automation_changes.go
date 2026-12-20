// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"reflect"
	"strconv"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	routeDryRunAutomation = "POST /instances/{instanceID}/automations/dry-run"
	routeCreateAutomation = "POST /instances/{instanceID}/automations"
	routeUpdateAutomation = "PUT /instances/{instanceID}/automations/{ruleID}"
)

var errRuleNotObject = errors.New("rule must be a JSON object, as get_automation_reference describes")

var errRuleRunsProgram = errors.New("save_automation cannot save a rule with an enabled externalProgram action, " +
	"because that action runs a program on the server; do this in qui")

type ruleBody map[string]jsontext.Value

func parseRule(raw jsontext.Value) (ruleBody, error) {
	var body ruleBody
	if err := json.Unmarshal(raw, &body); err != nil {
		return nil, fmt.Errorf("%w: %w", errRuleNotObject, err)
	}
	if body == nil {
		return nil, errRuleNotObject
	}
	delete(body, "willNotRunOn")
	return body, nil
}

type programAction struct {
	Conditions *struct {
		ExternalProgram *struct {
			Enabled bool `json:"enabled"`
		} `json:"externalProgram"`
	} `json:"conditions"`
}

func checkNoProgram(raw []byte) error {
	var rule programAction
	if err := json.Unmarshal(raw, &rule); err != nil {
		return fmt.Errorf("rule: %w", err)
	}
	if rule.Conditions != nil && rule.Conditions.ExternalProgram != nil && rule.Conditions.ExternalProgram.Enabled {
		return errRuleRunsProgram
	}
	return nil
}

func automationChangeSchemas[In, Out any](instanceOptional bool) func() (*jsonschema.Schema, *jsonschema.Schema) {
	return func() (*jsonschema.Schema, *jsonschema.Schema) {
		types := maps.Clone(automationSchemaTypes)
		types[reflect.TypeFor[jsontext.Value]()] = &jsonschema.Schema{Type: "object"}
		in := mustSchema[In](types)
		if instanceOptional {
			in = withOptionalInstance(in)
		}
		return in, mustSchema[Out](automationSchemaTypes)
	}
}

type dryRunAutomationInput struct {
	InstanceID int            `json:"instance_id" jsonschema:"the ID of the instance, from list_instances"`
	Global     bool           `json:"global,omitzero" jsonschema:"true when the rule is a Global rule, which runs on every instance; it then runs on the instance of instance_id"`
	Rule       jsontext.Value `json:"rule" jsonschema:"the drafted rule as JSON, with the keys of get_automation_reference; it may have any action"`
}

type apiDryRun struct {
	Activities []apiAutomationActivity `json:"activities"`
}

type dryRunAutomationOutput struct {
	Activity []automationActivity `json:"activity" jsonschema:"what the rule would do now: an entry for each action, with its counts in details, and an entry for each torrent that a delete would remove; one dry_run_no_match entry when the rule matches nothing"`
}

var dryRunAutomationSchemas = sync.OnceValues(automationChangeSchemas[dryRunAutomationInput, dryRunAutomationOutput](false))

var dryRunAutomationTool = namedTool{
	name:       dryRunAutomationName,
	operations: []string{routeDryRunAutomation},
	add: func(server *sdk.Server, c toolCaller) {
		in, out := dryRunAutomationSchemas()
		sdk.AddTool(server, &sdk.Tool{
			Name: c.tool,
			Description: "Runs a drafted Automation rule once as a Dry run, with any action, and gives what it would do now. It saves no rule and changes no torrent. " +
				"qui records the result in the Recent Activity as a Dry run. To see which torrents a delete, category or tag action matches, use preview_automation. With global, it runs a drafted Global rule on the instance of instance_id. Among torrents that the sort of the rule leaves equal, a run of the saved rule may take another order than this answer.",
			Annotations:  &sdk.ToolAnnotations{DestructiveHint: new(false), OpenWorldHint: new(false)},
			InputSchema:  in,
			OutputSchema: out,
		}, func(ctx context.Context, _ *sdk.CallToolRequest, in dryRunAutomationInput) (*sdk.CallToolResult, dryRunAutomationOutput, error) {
			out, err := dryRunAutomation(ctx, c, in)
			return nil, out, err
		})
	},
}

func dryRunAutomation(ctx context.Context, c toolCaller, in dryRunAutomationInput) (dryRunAutomationOutput, error) {
	body, err := parseRule(in.Rule)
	if err != nil {
		return dryRunAutomationOutput{}, err
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return dryRunAutomationOutput{}, fmt.Errorf("rule: %w", err)
	}
	var run apiDryRun
	route, req := draftRequest(in.InstanceID, in.Global, routeDryRunAutomation, routeDryRunGlobalAutomation, raw)
	if err := c.run(ctx, c.operation(route), req, &run); err != nil {
		return dryRunAutomationOutput{}, err
	}
	out := dryRunAutomationOutput{Activity: make([]automationActivity, 0, len(run.Activities))}
	for _, row := range run.Activities {
		out.Activity = append(out.Activity, row.forClient())
	}
	return out, nil
}

type saveAutomationInput struct {
	InstanceID int            `json:"instance_id" jsonschema:"the ID of the instance, from list_instances"`
	Global     bool           `json:"global,omitzero" jsonschema:"true to save a Global rule, which runs on every instance, in place of instance_id"`
	RuleID     int            `json:"rule_id,omitempty" jsonschema:"the ID of the rule to edit, from list_automations; leave it out to save a new rule"`
	Rule       jsontext.Value `json:"rule" jsonschema:"the rule as JSON, with the keys of get_automation_reference; an edit keeps each top-level key that this leaves out, a key set to null takes the default of qui, and conditions replaces the stored conditions whole, so it holds every action that the rule keeps"`
}

type saveAutomationOutput struct {
	Rule         automationRule `json:"rule" jsonschema:"the rule as qui saved it"`
	NoLongerLive bool           `json:"no_longer_live" jsonschema:"true when the edit turned a live rule into a Dry run, so it no longer acts on torrents"`
	Next         string         `json:"next" jsonschema:"what to tell the user"`
}

const (
	savedAsDryRun = "qui saved the rule as a Dry run: it records what it would do and changes no torrent. " +
		"Tell the user to check it and switch it live in qui."
	liveRuleBecameDryRun = "qui saved the edit as a Dry run. The rule was live and is no longer live: it changes no torrent until the user switches it live in qui again. " +
		"Tell the user."
)

var saveAutomationSchemas = sync.OnceValues(automationChangeSchemas[saveAutomationInput, saveAutomationOutput](true))

var saveAutomationTool = namedTool{
	name:       saveAutomationName,
	operations: []string{routeCreateAutomation, routeUpdateAutomation, routeListAutomations},
	add: func(server *sdk.Server, c toolCaller) {
		in, out := saveAutomationSchemas()
		sdk.AddTool(server, &sdk.Tool{
			Name: c.tool,
			Description: "Saves a new Automation rule, or an edit of a rule, always as a Dry run, also when the rule says otherwise. An edit of a live rule makes it a Dry run, so it stops acting until the user switches it live in qui. " +
				"Show the user what the rule matches with preview_automation or dry_run_automation, and save only after the user agrees. " +
				"It refuses a rule with an enabled externalProgram action. With global, it saves a Global rule, which runs on every instance.",
			Annotations:  &sdk.ToolAnnotations{DestructiveHint: new(true), OpenWorldHint: new(false)},
			InputSchema:  in,
			OutputSchema: out,
		}, func(ctx context.Context, _ *sdk.CallToolRequest, in saveAutomationInput) (*sdk.CallToolResult, saveAutomationOutput, error) {
			out, err := saveAutomation(ctx, c, in)
			return nil, out, err
		})
	},
}

type storedRuleState struct {
	ID      int  `json:"id"`
	Enabled bool `json:"enabled"`
	DryRun  bool `json:"dryRun"`
}

func storedRule(ctx context.Context, c toolCaller, owner ruleOwner, ruleID int) (ruleBody, bool, error) {
	var rules []jsontext.Value
	if err := c.run(ctx, c.operation(owner.list), request{path: owner.path}, &rules); err != nil {
		return nil, false, err
	}
	for _, raw := range rules {
		var state storedRuleState
		if err := json.Unmarshal(raw, &state); err != nil {
			return nil, false, fmt.Errorf("qui answered %s with a rule that this tool cannot read: %w", owner.list, err)
		}
		if state.ID != ruleID {
			continue
		}
		body, err := parseRule(raw)
		if err != nil {
			return nil, false, err
		}
		return body, state.Enabled && !state.DryRun, nil
	}
	return nil, false, fmt.Errorf("%s has no rule %d; list_automations lists its rules", owner.name, ruleID)
}

func saveAutomation(ctx context.Context, c toolCaller, in saveAutomationInput) (saveAutomationOutput, error) {
	body, err := parseRule(in.Rule)
	if err != nil {
		return saveAutomationOutput{}, err
	}
	owner, err := ruleOwnerOf(in.InstanceID, in.Global)
	if err != nil {
		return saveAutomationOutput{}, err
	}
	req := request{path: maps.Clone(owner.path)}
	route, wasLive := owner.create, false
	if in.RuleID != 0 {
		stored, live, err := storedRule(ctx, c, owner, in.RuleID)
		if err != nil {
			return saveAutomationOutput{}, err
		}
		maps.Copy(stored, body)
		body, route, wasLive = stored, owner.update, live
		req.path["ruleID"] = strconv.Itoa(in.RuleID)
	}
	body["dryRun"] = jsontext.Value("true")
	if req.body, err = json.Marshal(body); err != nil {
		return saveAutomationOutput{}, fmt.Errorf("rule: %w", err)
	}
	if err := checkNoProgram(req.body); err != nil {
		return saveAutomationOutput{}, err
	}

	op := c.operation(route)
	out := saveAutomationOutput{NoLongerLive: wasLive, Next: savedAsDryRun}
	if err := c.run(ctx, op, req, &out.Rule); err != nil {
		return saveAutomationOutput{}, err
	}
	c.recordChange(change{tool: c.tool, operation: op.op.key(), instance: req.path["instanceID"]})
	if wasLive {
		out.Next = liveRuleBecameDryRun
	}
	return out, nil
}
