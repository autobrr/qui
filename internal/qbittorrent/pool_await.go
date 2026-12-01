// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"time"
)

func (cp *ClientPool) AwaitClient(ctx context.Context, instanceID int) (*Client, error) {
	return cp.AwaitClientWithTimeout(ctx, instanceID, 60*time.Second)
}

func (cp *ClientPool) AwaitClientWithTimeout(ctx context.Context, instanceID int, timeout time.Duration) (*Client, error) {
	return cp.getClient(ctx, instanceID, timeout, true)
}

type instanceLock chan struct{}

func (l instanceLock) Lock() { l <- struct{}{} }

func (l instanceLock) Unlock() { <-l }

func (l instanceLock) TryLock() bool {
	select {
	case l <- struct{}{}:
		return true
	default:
		return false
	}
}

func (l instanceLock) lockWithin(ctx context.Context) error {
	select {
	case l <- struct{}{}:
		return nil
	case <-ctx.Done():
		return context.Cause(ctx)
	}
}
