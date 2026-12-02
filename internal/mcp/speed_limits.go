// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

type setSpeedLimitsInput struct {
	InstanceID               int    `json:"instance_id" jsonschema:"the ID of the instance, from list_instances"`
	DownloadLimit            *int64 `json:"download_limit,omitzero" jsonschema:"the global download limit in bytes per second; 0 means no limit"`
	UploadLimit              *int64 `json:"upload_limit,omitzero" jsonschema:"the global upload limit in bytes per second; 0 means no limit"`
	AlternativeDownloadLimit *int64 `json:"alternative_download_limit,omitzero" jsonschema:"the download limit while the alternative speed limits are on, in bytes per second; 0 means no limit"`
	AlternativeUploadLimit   *int64 `json:"alternative_upload_limit,omitzero" jsonschema:"the upload limit while the alternative speed limits are on, in bytes per second; 0 means no limit"`
	AlternativeSpeedLimits   *bool  `json:"alternative_speed_limits,omitzero" jsonschema:"true switches the alternative speed limits on, false switches them off"`
}

type speedLimitsPatch struct {
	DownloadLimit            *int64 `json:"dl_limit,omitzero"`
	UploadLimit              *int64 `json:"up_limit,omitzero"`
	AlternativeDownloadLimit *int64 `json:"alt_dl_limit,omitzero"`
	AlternativeUploadLimit   *int64 `json:"alt_up_limit,omitzero"`
}

type speedLimitsOutput struct {
	DownloadLimit            int64 `json:"download_limit" jsonschema:"the global download limit now, in bytes per second; 0 means no limit"`
	UploadLimit              int64 `json:"upload_limit" jsonschema:"the global upload limit now, in bytes per second; 0 means no limit"`
	AlternativeDownloadLimit int64 `json:"alternative_download_limit"`
	AlternativeUploadLimit   int64 `json:"alternative_upload_limit"`
	AlternativeSpeedLimits   bool  `json:"alternative_speed_limits" jsonschema:"whether the alternative speed limits are on now"`
}

type preferenceField struct {
	Key   string         `json:"key"`
	Value jsontext.Value `json:"value"`
}

type speedLimitsMode struct {
	Enabled bool `json:"enabled"`
}

const (
	routeSetPreferences          = "PATCH /instances/{instanceID}/preferences"
	routeToggleSpeedLimits       = "POST /instances/{instanceID}/alternative-speed-limits/toggle"
	routeGetPreferences          = "GET /instances/{instanceID}/preferences"
	routeGetAlternativeSpeedMode = "GET /instances/{instanceID}/alternative-speed-limits"
)

var setSpeedLimitsTool = namedTool{
	name:       "set_speed_limits",
	operations: []string{routeSetPreferences, routeToggleSpeedLimits},
	add: func(server *sdk.Server, c toolCaller) {
		sdk.AddTool(server, &sdk.Tool{
			Name: c.tool,
			Description: "Sets the global download and upload limits of an instance, the alternative limits, and whether the alternative speed limits are on. " +
				"A value that is left out stays as it is. The answer gives every limit as the instance has it now. Other qBittorrent settings are done in qui.",
			Annotations: &sdk.ToolAnnotations{DestructiveHint: new(false), IdempotentHint: true, OpenWorldHint: new(false)},
		}, func(ctx context.Context, _ *sdk.CallToolRequest, in setSpeedLimitsInput) (*sdk.CallToolResult, speedLimitsOutput, error) {
			out, err := setSpeedLimits(ctx, c, in)
			return nil, out, err
		})
	},
}

func setSpeedLimits(ctx context.Context, c toolCaller, in setSpeedLimitsInput) (speedLimitsOutput, error) {
	patch := speedLimitsPatch{
		DownloadLimit: in.DownloadLimit, UploadLimit: in.UploadLimit,
		AlternativeDownloadLimit: in.AlternativeDownloadLimit, AlternativeUploadLimit: in.AlternativeUploadLimit,
	}
	limits := []*int64{patch.DownloadLimit, patch.UploadLimit, patch.AlternativeDownloadLimit, patch.AlternativeUploadLimit}
	changesLimits := false
	for _, limit := range limits {
		if limit == nil {
			continue
		}
		if *limit < 0 {
			return speedLimitsOutput{}, errors.New("a limit is 0 or more bytes per second; 0 means no limit")
		}
		changesLimits = true
	}
	if !changesLimits && in.AlternativeSpeedLimits == nil {
		return speedLimitsOutput{}, errors.New("name at least one limit or alternative_speed_limits")
	}

	instance := strconv.Itoa(in.InstanceID)
	req := request{path: pathValues{"instanceID": instance}}
	var changed []string
	defer func() {
		if len(changed) > 0 {
			c.recordChange(change{tool: c.tool, operation: strings.Join(changed, ", "), instance: instance})
		}
	}()

	var view []preferenceField
	if changesLimits {
		body, err := json.Marshal(patch)
		if err != nil {
			return speedLimitsOutput{}, err
		}
		setReq := req
		setReq.body = body
		if err := c.run(ctx, c.operation(routeSetPreferences), setReq, &view); err != nil {
			return speedLimitsOutput{}, err
		}
		changed = append(changed, routeSetPreferences)
	} else if err := c.run(ctx, c.generalRead(routeGetPreferences), req, &view); err != nil {
		return speedLimitsOutput{}, err
	}

	mode, switched, err := switchAlternativeLimits(ctx, c, req, in.AlternativeSpeedLimits)
	if switched {
		changed = append(changed, routeToggleSpeedLimits)
	}
	if err != nil {
		return speedLimitsOutput{}, afterLimits(changesLimits, err)
	}

	out := speedLimitsOutput{AlternativeSpeedLimits: mode.Enabled}
	fields := map[string]*int64{
		"dl_limit": &out.DownloadLimit, "up_limit": &out.UploadLimit,
		"alt_dl_limit": &out.AlternativeDownloadLimit, "alt_up_limit": &out.AlternativeUploadLimit,
	}
	for _, field := range view {
		if target, ok := fields[field.Key]; ok {
			if err := json.Unmarshal(field.Value, target); err != nil {
				return speedLimitsOutput{}, err
			}
		}
	}
	return out, nil
}

var alternativeLimitSwitches sync.Map

func switchAlternativeLimits(ctx context.Context, c toolCaller, req request, want *bool) (speedLimitsMode, bool, error) {
	lock, _ := alternativeLimitSwitches.LoadOrStore(req.path["instanceID"], &sync.Mutex{})
	mu, _ := lock.(*sync.Mutex)
	mu.Lock()
	defer mu.Unlock()

	var mode speedLimitsMode
	if err := c.run(ctx, c.generalRead(routeGetAlternativeSpeedMode), req, &mode); err != nil {
		return mode, false, err
	}
	if want == nil || *want == mode.Enabled {
		return mode, false, nil
	}
	if err := c.run(ctx, c.operation(routeToggleSpeedLimits), req, &mode); err != nil {
		return mode, false, err
	}
	if mode.Enabled != *want {
		return mode, true, fmt.Errorf("the alternative speed limits changed while qui switched them and are now %s; call this tool again", onOff(mode.Enabled))
	}
	return mode, true, nil
}

func afterLimits(changesLimits bool, err error) error {
	if !changesLimits {
		return err
	}
	return fmt.Errorf("the limits are saved, but: %w", err)
}

func onOff(on bool) string {
	if on {
		return "on"
	}
	return "off"
}
