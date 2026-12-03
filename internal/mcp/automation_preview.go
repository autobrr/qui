// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"maps"
	"reflect"
	"strconv"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

const maxPreviewLimit = 100

type previewView string

const (
	previewNeeded   previewView = "needed"
	previewEligible previewView = "eligible"
)

type previewAutomationInput struct {
	InstanceID int            `json:"instance_id" jsonschema:"the ID of the instance, from list_instances"`
	Global     bool           `json:"global,omitzero" jsonschema:"true when the rule is a Global rule, which runs on every instance; it then previews on the instance of instance_id"`
	Rule       jsontext.Value `json:"rule" jsonschema:"the drafted rule as JSON, with the keys of get_automation_reference; it needs an enabled delete, category or tag action"`
	Limit      int            `json:"limit,omitempty" jsonschema:"the most torrents to return; 25 when left out, at most 100"`
	Offset     int            `json:"offset,omitempty" jsonschema:"the number of matches to skip, to page through them"`
	View       previewView    `json:"view,omitempty" jsonschema:"for a delete rule with a free space condition: needed gives the torrents that the rule deletes to free the space, eligible every torrent that it may delete; needed when left out"`
}

type previewTorrent struct {
	Name           string   `json:"name"`
	Hash           string   `json:"hash"`
	Size           int64    `json:"size"`
	Ratio          float64  `json:"ratio"`
	SeedingTime    int64    `json:"seeding_time"`
	Tracker        string   `json:"tracker"`
	Category       string   `json:"category"`
	Tags           string   `json:"tags"`
	State          string   `json:"state"`
	AddedOn        int64    `json:"added_on"`
	Progress       float64  `json:"progress"`
	IsUnregistered bool     `json:"is_unregistered,omitzero"`
	IsCrossSeed    bool     `json:"is_cross_seed,omitzero"`
	IsHardlinkCopy bool     `json:"is_hardlink_copy,omitzero"`
	Score          *float64 `json:"score,omitempty" jsonschema:"the score of the torrent, for a rule that sorts by score"`
	WaitsUntil     int64    `json:"waits_until,omitzero" jsonschema:"for a torrent in the Unregistered wait of a delete, when the wait ends"`
}

type apiPreviewTorrent struct {
	Name           string   `json:"name"`
	Hash           string   `json:"hash"`
	Size           int64    `json:"size"`
	Ratio          float64  `json:"ratio"`
	SeedingTime    int64    `json:"seedingTime"`
	Tracker        string   `json:"tracker"`
	Category       string   `json:"category"`
	Tags           string   `json:"tags"`
	State          string   `json:"state"`
	AddedOn        int64    `json:"addedOn"`
	Progress       float64  `json:"progress"`
	IsUnregistered bool     `json:"isUnregistered"`
	IsCrossSeed    bool     `json:"isCrossSeed"`
	IsHardlinkCopy bool     `json:"isHardlinkCopy"`
	Score          *float64 `json:"score"`
	WaitsUntil     int64    `json:"waitsUntil"`
}

type ruleSkip struct {
	Field    string `json:"field"`
	Requires string `json:"requires" jsonschema:"the qBittorrent version that the field needs"`
}

type apiPreview struct {
	TotalMatches   int                 `json:"totalMatches"`
	WaitingCount   int                 `json:"waitingCount"`
	CrossSeedCount int                 `json:"crossSeedCount"`
	Examples       []apiPreviewTorrent `json:"examples"`
	Skipped        *ruleSkip           `json:"skipped"`
}

type previewAutomationOutput struct {
	TotalMatches   int              `json:"total_matches" jsonschema:"the number of torrents that the rule matches, also those past the limit"`
	WaitingCount   int              `json:"waiting_count,omitzero" jsonschema:"matches that wait for the Unregistered wait of the delete to end"`
	CrossSeedCount int              `json:"cross_seed_count,omitzero" jsonschema:"cross-seeds that a delete would also remove"`
	Torrents       []previewTorrent `json:"torrents"`
	Skipped        *ruleSkip        `json:"skipped,omitempty" jsonschema:"set when the rule reads a field that the qBittorrent of the instance does not send, so the rule would act on nothing"`
}

const routePreviewAutomation = "POST /instances/{instanceID}/automations/preview"

var previewAutomationSchemas = sync.OnceValues(func() (inputSchemas, *jsonschema.Schema) {
	types := maps.Clone(automationSchemaTypes)
	types[reflect.TypeFor[jsontext.Value]()] = &jsonschema.Schema{Type: "object"}
	types[reflect.TypeFor[previewView]()] = &jsonschema.Schema{Type: "string", Enum: []any{string(previewNeeded), string(previewEligible)}}
	return splitGlobal(mustSchema[previewAutomationInput](types), false), mustSchema[previewAutomationOutput](types)
})

var previewAutomationTool = namedTool{
	name:       "preview_automation",
	operations: []string{routePreviewAutomation},
	add: func(server *sdk.Server, c toolCaller) {
		in, out := previewAutomationSchemas()
		sdk.AddTool(server, &sdk.Tool{
			Name: c.tool,
			Description: withGlobal(c.workflowSharing,
				"Gives the torrents that a drafted Automation rule matches now, the way the Preview of the rule editor in qui does, and saves nothing. "+
					"It previews the delete, the category or the tag action of the rule. Use it to check a rule before the user saves it.",
				"With global, it previews a drafted Global rule on the instance of instance_id."),
			Annotations:  readOnly(),
			InputSchema:  in.offered(c.workflowSharing),
			OutputSchema: out,
		}, func(ctx context.Context, _ *sdk.CallToolRequest, in previewAutomationInput) (*sdk.CallToolResult, previewAutomationOutput, error) {
			out, err := previewAutomation(ctx, c, in)
			return nil, out, err
		})
	},
}

func previewAutomation(ctx context.Context, c toolCaller, in previewAutomationInput) (previewAutomationOutput, error) {
	var body map[string]jsontext.Value
	if err := json.Unmarshal(in.Rule, &body); err != nil {
		return previewAutomationOutput{}, fmt.Errorf("rule must be a JSON object, as get_automation_reference describes: %w", err)
	}
	delete(body, "previewLimit")
	delete(body, "previewOffset")
	delete(body, "previewView")
	if in.Limit > 0 {
		body["previewLimit"] = jsontext.Value(strconv.Itoa(min(in.Limit, maxPreviewLimit)))
	}
	if in.Offset > 0 {
		body["previewOffset"] = jsontext.Value(strconv.Itoa(in.Offset))
	}
	if in.View != "" {
		body["previewView"] = jsontext.Value(strconv.Quote(string(in.View)))
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return previewAutomationOutput{}, fmt.Errorf("rule: %w", err)
	}
	var preview apiPreview
	route, req := draftRequest(in.InstanceID, in.Global, routePreviewAutomation, routePreviewGlobalAutomation, raw)
	if err := c.run(ctx, c.operation(route), req, &preview); err != nil {
		return previewAutomationOutput{}, err
	}
	out := previewAutomationOutput{
		TotalMatches: preview.TotalMatches, WaitingCount: preview.WaitingCount, CrossSeedCount: preview.CrossSeedCount,
		Torrents: make([]previewTorrent, 0, len(preview.Examples)), Skipped: preview.Skipped,
	}
	for _, t := range preview.Examples {
		out.Torrents = append(out.Torrents, previewTorrent(t))
	}
	return out, nil
}
