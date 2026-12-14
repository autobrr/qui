// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"fmt"
	"time"

	"github.com/pkg/errors"
)

type InstanceHealthBlockerKind string

const (
	InstanceHealthBlockerBackoff               InstanceHealthBlockerKind = "backoff"
	InstanceHealthBlockerHealthCheckInProgress InstanceHealthBlockerKind = "health-check-in-progress"
)

type InstanceHealthBlockerError struct {
	Kind       InstanceHealthBlockerKind
	InstanceID int
	RetryAfter time.Duration
}

func (e *InstanceHealthBlockerError) Error() string {
	if e == nil {
		return ""
	}

	switch e.Kind {
	case InstanceHealthBlockerBackoff:
		if e.RetryAfter > 0 {
			return fmt.Sprintf("instance %d is in backoff period, will retry in %s", e.InstanceID, e.RetryAfter.Round(time.Second))
		}
		return fmt.Sprintf("instance %d is in backoff period, will retry later", e.InstanceID)
	case InstanceHealthBlockerHealthCheckInProgress:
		return fmt.Sprintf("instance %d health check already in progress", e.InstanceID)
	default:
		return fmt.Sprintf("instance %d qBittorrent health is blocked", e.InstanceID)
	}
}

func (e *InstanceHealthBlockerError) Is(target error) bool {
	if e == nil {
		return false
	}
	switch target {
	case ErrInstanceInBackoff:
		return e.Kind == InstanceHealthBlockerBackoff
	case ErrHealthCheckInProgress:
		return e.Kind == InstanceHealthBlockerHealthCheckInProgress
	default:
		return false
	}
}

func InstanceHealthBlockerMessage(err error) (string, bool) {
	var blocker *InstanceHealthBlockerError
	if !errors.As(err, &blocker) {
		return "", false
	}

	switch blocker.Kind {
	case InstanceHealthBlockerBackoff:
		if blocker.RetryAfter > 0 {
			return fmt.Sprintf("qBittorrent instance %d is in health-check backoff after a failed connection; retrying in %s", blocker.InstanceID, blocker.RetryAfter.Round(time.Second)), true
		}
		return fmt.Sprintf("qBittorrent instance %d is in health-check backoff after a failed connection; retrying later", blocker.InstanceID), true
	case InstanceHealthBlockerHealthCheckInProgress:
		return fmt.Sprintf("qBittorrent instance %d is already running a health check; retry shortly", blocker.InstanceID), true
	default:
		return blocker.Error(), true
	}
}
