// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"context"
	"errors"
	"fmt"
	"slices"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/autobrr/qui/internal/models"
)

const requiresUserInteraction = "anthropic/requiresUserInteraction"

var errDeletesOff = errors.New(deletesTurnedOff)

type Settings interface {
	Get(ctx context.Context) (models.MCPSettings, error)
}

type deletesAllowed struct{}

func (c caller) deletesAllowed(ctx context.Context) (deletesAllowed, error) {
	settings, err := c.settings.Get(ctx)
	if err != nil {
		return deletesAllowed{}, fmt.Errorf("qui could not read its MCP settings, so it deleted nothing: %w", err)
	}
	if !settings.AllowDeletes {
		return deletesAllowed{}, errDeletesOff
	}
	return deletesAllowed{}, nil
}

type destructiveOperation struct {
	op *Operation
}

func (d destructiveOperation) operation() *Operation {
	return d.op
}

func (deletesAllowed) destructive(op *Operation) (destructiveOperation, error) {
	if err := op.deleteRefusal(); err != nil {
		return destructiveOperation{}, err
	}
	return destructiveOperation{op}, nil
}

func (deletesAllowed) named(tool, key string) destructiveOperation {
	return destructiveOperation{operationCatalog().named(tool, key).op}
}

func (op *Operation) deleteRefusal() error {
	switch op.entry.Reach {
	case ReachDestructive:
		return nil
	case ReachNamedTool:
		return fmt.Errorf("%s is the job of %s; call that tool instead", op.key(), toolList(op.entry.Tools))
	case ReachOffLimits:
		return fmt.Errorf("%s is off limits: %s", op.key(), op.entry.Reason)
	case ReachGeneral:
		return fmt.Errorf("%s deletes nothing; run it through `%s`", op.key(), operationToolFor(op.level()))
	}
	return fmt.Errorf("%s has the Reach %q, which no tool runs", op.key(), op.entry.Reach)
}

func deleteAnnotations() *sdk.ToolAnnotations {
	return &sdk.ToolAnnotations{DestructiveHint: new(true), OpenWorldHint: new(true)}
}

func deleteMeta() sdk.Meta {
	return sdk.Meta{requiresUserInteraction: true}
}

func deleteOperationVisibleTo(key *models.APIKey) bool {
	return key == nil || slices.ContainsFunc(key.Permissions, func(p models.Permission) bool { return p.Level != models.LevelRead })
}

func addDeleteOperationTool(server *sdk.Server, c caller) {
	schemas := operationToolSchemaSets()
	sdk.AddTool(server, &sdk.Tool{
		Name: deleteOperationTool,
		Description: "Runs an Operation that deletes saved data, such as a category, a tag, an RSS rule or the trackers of a torrent, " +
			"with its path parameters, its query and its body. It runs only while the user has turned on Allow deletes in qui's MCP settings, " +
			"and only after the user agreed to this delete. Another tool runs a read, a job, a change or a Named tool Operation; the refusal names it.",
		Annotations:  deleteAnnotations(),
		Meta:         deleteMeta(),
		InputSchema:  schemas.operationIn,
		OutputSchema: schemas.operationOut,
	}, func(ctx context.Context, _ *sdk.CallToolRequest, in operationInput) (*sdk.CallToolResult, operationOutput, error) {
		op, err := operationCatalog().find(in.Operation)
		if err != nil {
			return nil, operationOutput{}, err
		}
		if err := op.deleteRefusal(); err != nil {
			return nil, operationOutput{}, err
		}
		proof, err := c.deletesAllowed(ctx)
		if err != nil {
			return nil, operationOutput{}, err
		}
		run, err := proof.destructive(op)
		if err != nil {
			return nil, operationOutput{}, err
		}
		req := in.request()
		sent, err := c.send(ctx, run, req)
		if err != nil {
			return nil, operationOutput{}, err
		}
		c.recordChange(change{tool: deleteOperationTool, operation: op.key(), instance: op.instance(req.path)})
		answer, err := c.passOn(op, sent)
		return nil, operationOutput{Answer: answer}, err
	})
}
