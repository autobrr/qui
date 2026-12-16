// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"

	"github.com/autobrr/qui/pkg/infohash"
)

type hiddenHashOrderKey struct{}

func WithHiddenHashOrder(ctx context.Context, hidden bool) context.Context {
	if !hidden {
		return ctx
	}
	return context.WithValue(ctx, hiddenHashOrderKey{}, true)
}

func hidesHashOrder(ctx context.Context) bool {
	hidden, _ := ctx.Value(hiddenHashOrderKey{}).(bool)
	return hidden
}

func (c *EvalContext) compareHashes(a, b string) int {
	return infohash.Compare(c != nil && c.hidesHashOrder)(a, b)
}
