// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"cmp"
	"context"
	_ "embed"
	"encoding/json/jsontext"
	"net/url"
	"reflect"
	"strconv"
	"sync"
	"time"

	"github.com/google/jsonschema-go/jsonschema"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/autobrr/qui/internal/models"
)

//go:embed automation_reference.md
var automationReference string

var readAutomations = &models.Permission{Area: models.AreaAutomations, Level: models.LevelRead}

var automationSchemaTypes = map[reflect.Type]*jsonschema.Schema{
	reflect.TypeFor[jsontext.Value](): {},
}

type automationReferenceOutput struct {
	Reference string `json:"reference" jsonschema:"every key of a rule as JSON, every condition field and every operator of this qui version, in Markdown"`
}

var getAutomationReferenceTool = namedTool{
	name:  "get_automation_reference",
	needs: readAutomations,
	add: func(server *sdk.Server, c toolCaller) {
		sdk.AddTool(server, &sdk.Tool{
			Name: c.tool,
			Description: "Gives the reference of an Automation rule as JSON in this qui version: every key, every condition field with its operators and values, and every operator. " +
				"Read it before you write or explain a rule.",
			Annotations: readOnly(),
		}, func(context.Context, *sdk.CallToolRequest, struct{}) (*sdk.CallToolResult, automationReferenceOutput, error) {
			reference := automationReference
			if c.workflowSharing {
				reference += globalRulesReference
			}
			result := &sdk.CallToolResult{Content: []sdk.Content{&sdk.TextContent{Text: reference}}}
			return result, automationReferenceOutput{Reference: reference}, nil
		})
	},
}

type automationRule struct {
	ID              int            `json:"id"`
	Name            string         `json:"name"`
	TrackerPattern  string         `json:"trackerPattern"`
	Enabled         bool           `json:"enabled"`
	DryRun          bool           `json:"dryRun" jsonschema:"when true, the rule only records what it would do"`
	Notify          bool           `json:"notify"`
	SortOrder       int            `json:"sortOrder"`
	IntervalSeconds *int           `json:"intervalSeconds,omitempty"`
	Conditions      jsontext.Value `json:"conditions" jsonschema:"the actions of the rule, each with its condition, as get_automation_reference describes them"`
	FreeSpaceSource jsontext.Value `json:"freeSpaceSource,omitempty"`
	SortingConfig   jsontext.Value `json:"sortingConfig,omitempty"`
	WillNotRunOn    []instanceSkip `json:"willNotRunOn,omitempty" jsonschema:"for a Global rule, each instance where it does not run, and why"`
}

type listAutomationsOutput struct {
	Rules []automationRule `json:"rules" jsonschema:"the rules in the order in which they run, with the keys of get_automation_reference"`
}

type listAutomationsInput struct {
	InstanceID int  `json:"instance_id" jsonschema:"the ID of the instance, from list_instances"`
	Global     bool `json:"global,omitzero" jsonschema:"true for the Global rules, which run on every instance, in place of instance_id"`
}

const routeListAutomations = "GET /instances/{instanceID}/automations"

var listAutomationsSchemas = sync.OnceValues(func() (gatedSchema, gatedSchema) {
	return splitGlobal(mustSchema[listAutomationsInput](automationSchemaTypes), true), gateGlobal(mustSchema[listAutomationsOutput](automationSchemaTypes))
})

var listAutomationsTool = namedTool{
	name:       "list_automations",
	operations: []string{routeListAutomations},
	add: func(server *sdk.Server, c toolCaller) {
		in, out := listAutomationsSchemas()
		sdk.AddTool(server, &sdk.Tool{
			Name: c.tool,
			Description: withGlobal(c.workflowSharing,
				"Lists the Automation rules of an instance, each with its actions and conditions, and whether it is enabled and a Dry run.",
				"With global, it lists the Global rules, which run on every instance."),
			Annotations:  readOnly(),
			InputSchema:  in.offered(c.workflowSharing),
			OutputSchema: out.offered(c.workflowSharing),
		}, func(ctx context.Context, _ *sdk.CallToolRequest, in listAutomationsInput) (*sdk.CallToolResult, listAutomationsOutput, error) {
			owner, err := c.ruleOwner(in.InstanceID, in.Global)
			if err != nil {
				return nil, listAutomationsOutput{}, err
			}
			out := listAutomationsOutput{Rules: []automationRule{}}
			err = c.run(ctx, c.operation(owner.list), request{path: owner.path}, &out.Rules)
			return nil, out, err
		})
	},
}

const (
	defaultActivityLimit = 50
	maxActivityLimit     = 200
)

type listAutomationActivityInput struct {
	InstanceID int `json:"instance_id" jsonschema:"the ID of the instance, from list_instances"`
	Limit      int `json:"limit,omitempty" jsonschema:"the most entries to return, newest first; 50 when left out, at most 200"`
}

type apiAutomationActivity struct {
	ID            int            `json:"id"`
	Hash          string         `json:"hash"`
	TorrentName   string         `json:"torrentName"`
	TrackerDomain string         `json:"trackerDomain"`
	Action        string         `json:"action"`
	RuleID        *int           `json:"ruleId"`
	RuleName      string         `json:"ruleName"`
	Outcome       string         `json:"outcome"`
	Reason        string         `json:"reason"`
	Details       jsontext.Value `json:"details"`
	CreatedAt     time.Time      `json:"createdAt"`
}

type automationActivity struct {
	ID          int            `json:"id"`
	CreatedAt   int64          `json:"created_at"`
	Action      string         `json:"action" jsonschema:"what the rule did, for example deleted_condition, tags_changed or paused"`
	Outcome     string         `json:"outcome" jsonschema:"success, failed, dry-run or skipped"`
	RuleID      *int           `json:"rule_id,omitempty"`
	RuleName    string         `json:"rule_name,omitempty"`
	Hash        string         `json:"hash,omitempty" jsonschema:"the torrent, when the entry is about one torrent"`
	TorrentName string         `json:"torrent_name,omitempty"`
	Tracker     string         `json:"tracker,omitempty"`
	Reason      string         `json:"reason,omitempty"`
	Details     jsontext.Value `json:"details,omitempty" jsonschema:"more about the entry, such as the counts of a run or whether a delete kept the files"`
}

type listAutomationActivityOutput struct {
	Activity []automationActivity `json:"activity" jsonschema:"newest first"`
	More     bool                 `json:"more" jsonschema:"whether older entries exist past the limit"`
}

const routeAutomationActivity = "GET /instances/{instanceID}/automations/activity"

var listAutomationActivitySchemas = sync.OnceValues(func() (*jsonschema.Schema, *jsonschema.Schema) {
	return mustSchema[listAutomationActivityInput](automationSchemaTypes), mustSchema[listAutomationActivityOutput](automationSchemaTypes)
})

var listAutomationActivityTool = namedTool{
	name:       "list_automation_activity",
	operations: []string{routeAutomationActivity},
	add: func(server *sdk.Server, c toolCaller) {
		in, out := listAutomationActivitySchemas()
		sdk.AddTool(server, &sdk.Tool{
			Name: c.tool,
			Description: "Lists the Recent Activity of the Automation rules of an instance, newest first. A deleted torrent has an entry of its own. " +
				"A run that changed torrents in another way, such as their tags, category or pause, has one entry with its counts in details, and this tool cannot list the torrents of that run. " +
				"Use it to answer what the rules did, for example what they deleted this week.",
			Annotations:  readOnly(),
			InputSchema:  in,
			OutputSchema: out,
		}, func(ctx context.Context, _ *sdk.CallToolRequest, in listAutomationActivityInput) (*sdk.CallToolResult, listAutomationActivityOutput, error) {
			out, err := listAutomationActivity(ctx, c, in)
			return nil, out, err
		})
	},
}

func listAutomationActivity(ctx context.Context, c toolCaller, in listAutomationActivityInput) (listAutomationActivityOutput, error) {
	limit := min(max(cmp.Or(in.Limit, defaultActivityLimit), 1), maxActivityLimit)
	req := request{
		path:  pathValues{"instanceID": strconv.Itoa(in.InstanceID)},
		query: url.Values{"limit": {strconv.Itoa(limit + 1)}},
	}
	var rows []apiAutomationActivity
	if err := c.run(ctx, c.operation(routeAutomationActivity), req, &rows); err != nil {
		return listAutomationActivityOutput{}, err
	}
	out := listAutomationActivityOutput{Activity: make([]automationActivity, 0, min(len(rows), limit)), More: len(rows) > limit}
	for _, row := range rows[:min(len(rows), limit)] {
		out.Activity = append(out.Activity, row.forClient())
	}
	return out, nil
}

func (row apiAutomationActivity) forClient() automationActivity {
	return automationActivity{
		ID: row.ID, CreatedAt: row.CreatedAt.Unix(), Action: row.Action, Outcome: row.Outcome,
		RuleID: row.RuleID, RuleName: row.RuleName, Hash: row.Hash, TorrentName: row.TorrentName,
		Tracker: row.TrackerDomain, Reason: row.Reason, Details: row.Details,
	}
}
