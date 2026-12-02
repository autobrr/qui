// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"context"
	"fmt"
	"math"
	"slices"
	"sync"
	"time"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/autobrr/qui/internal/models"
)

const (
	callsPerWindow = 120
	callWindow     = time.Minute
)

type CallCeiling struct {
	now   func() time.Time
	mu    sync.Mutex
	calls map[int][]time.Time
}

func NewCallCeiling(now func() time.Time) *CallCeiling {
	return &CallCeiling{now: now, calls: make(map[int][]time.Time)}
}

func (c *CallCeiling) take(key *models.APIKey) time.Duration {
	id := 0
	if key != nil {
		id = key.ID
	}
	now := c.now()
	c.mu.Lock()
	defer c.mu.Unlock()
	recent := c.calls[id]
	if first := slices.IndexFunc(recent, func(call time.Time) bool { return now.Before(call.Add(callWindow)) }); first >= 0 {
		recent = recent[first:]
	} else {
		recent = recent[:0]
	}
	if len(recent) >= callsPerWindow {
		c.calls[id] = recent
		return recent[0].Add(callWindow).Sub(now)
	}
	c.calls[id] = append(recent, now)
	return 0
}

func (c *CallCeiling) middleware(key *models.APIKey) sdk.Middleware {
	return func(next sdk.MethodHandler) sdk.MethodHandler {
		return func(ctx context.Context, method string, req sdk.Request) (sdk.Result, error) {
			if method != "tools/call" {
				return next(ctx, method, req)
			}
			if wait := c.take(key); wait > 0 {
				seconds := int(math.Ceil(wait.Seconds()))
				return &sdk.CallToolResult{IsError: true, Content: []sdk.Content{&sdk.TextContent{
					Text: fmt.Sprintf("qui takes at most %d tool calls a minute from one API key; slow down and wait %d seconds before the next call", callsPerWindow, seconds),
				}}}, nil
			}
			return next(ctx, method, req)
		}
	}
}
