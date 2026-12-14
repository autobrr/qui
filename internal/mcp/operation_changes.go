// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"context"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/autobrr/qui/internal/models"
)

type changeTool struct {
	level       models.PermissionLevel
	destructive bool
	description string
}

var changeTools = []changeTool{
	{models.LevelRun, false, "Starts a job of qui through an Operation that needs a Permission of the run level, such as a Dir Scan, an orphan scan or a search run, " +
		"with its path parameters, its query and its body. Another tool runs a read, a write, a Named tool Operation or a delete; the refusal names it."},
	{models.LevelWrite, true, "Changes qui through an Operation that needs a Permission of the write level, such as a new category or an edited RSS rule, " +
		"with its path parameters, its query and its body. Another tool runs a read, a job, a Named tool Operation or a delete; the refusal names it."},
}

func (t changeTool) visibleTo(key *models.APIKey) bool {
	for _, op := range operationCatalog().operations {
		if op.entry.Reach == ReachGeneral && op.level() == t.level && op.allowedFor(key) {
			return true
		}
	}
	return false
}

func (t changeTool) annotations() *sdk.ToolAnnotations {
	return &sdk.ToolAnnotations{DestructiveHint: new(t.destructive), OpenWorldHint: new(true)}
}

func addChangeTools(server *sdk.Server, c caller, key *models.APIKey, schemas operationToolSchemaSet) {
	for _, t := range changeTools {
		if !t.visibleTo(key) {
			continue
		}
		name := operationToolFor(t.level)
		sdk.AddTool(server, &sdk.Tool{
			Name:         name,
			Description:  t.description,
			Annotations:  t.annotations(),
			InputSchema:  schemas.operationIn,
			OutputSchema: schemas.operationOut,
		}, func(ctx context.Context, _ *sdk.CallToolRequest, in operationInput) (*sdk.CallToolResult, operationOutput, error) {
			op, req, sent, err := sendGeneral(ctx, c, t.level, in)
			if err != nil {
				return nil, operationOutput{}, err
			}
			c.recordChange(change{tool: name, operation: op.key(), instance: op.instance(req.path)})
			answer, err := c.passOn(op, sent)
			return nil, operationOutput{Answer: answer}, err
		})
	}
}
