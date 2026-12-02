// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"context"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

type instanceSummary struct {
	ID        int    `json:"id" jsonschema:"the instance ID that every other tool takes"`
	Name      string `json:"name"`
	Connected bool   `json:"connected" jsonschema:"whether qui reaches this qBittorrent now"`
}

type listInstancesOutput struct {
	Instances []instanceSummary `json:"instances"`
}

var listInstancesTool = namedTool{
	operations: []Operation{opListInstances},
	add: func(server *sdk.Server, c caller) {
		sdk.AddTool(server, &sdk.Tool{
			Name:        "list_instances",
			Description: "Lists the qBittorrent instances that qui manages, with the ID that every other tool takes and whether qui reaches each one now.",
			Annotations: readOnly(),
		}, func(context.Context, *sdk.CallToolRequest, struct{}) (*sdk.CallToolResult, listInstancesOutput, error) {
			var out listInstancesOutput
			err := c.run(opListInstances, nil, nil, &out.Instances)
			return nil, out, err
		})
	},
}
