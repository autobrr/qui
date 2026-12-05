// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package jackett

import (
	"errors"
	"fmt"
	"time"
)

type WaitKind string

const (
	WaitRateLimit           WaitKind = "rate_limit"
	WaitProwlarrUnavailable WaitKind = "prowlarr_unavailable"
	WaitProwlarrQueryLimit  WaitKind = "prowlarr_query_limit"
)

type IndexerWait struct {
	Kind  WaitKind  `json:"kind"`
	Until time.Time `json:"until"`
}

type RateLimitError struct {
	IndexerID   int
	IndexerName string
	Kind        WaitKind
	Scope       string
	RetryAt     time.Time
}

const FixInProwlarr = "Fix it in Prowlarr, then press Test there"

func UnavailableInProwlarrMessage(until time.Time) string {
	return "Unavailable in Prowlarr until " + localTime(until) + ". " + FixInProwlarr + "."
}

func localTime(t time.Time) string {
	return t.In(time.Local).Format(time.RFC3339)
}

func (e *RateLimitError) Error() string {
	until := localTime(e.RetryAt)
	switch e.Kind {
	case WaitProwlarrUnavailable:
		return fmt.Sprintf("indexer %s is Unavailable in Prowlarr until %s", e.IndexerName, until)
	case WaitProwlarrQueryLimit:
		return fmt.Sprintf("indexer %s reached its Prowlarr query limit until %s", e.IndexerName, until)
	default:
		return fmt.Sprintf("indexer %s %s rate-limited until %s", e.IndexerName, e.Scope, until)
	}
}

func (e *RateLimitError) Wait() *IndexerWait {
	return &IndexerWait{Kind: e.Kind, Until: e.RetryAt}
}

func WaitOf(err error) *IndexerWait {
	if rateLimitErr, ok := errors.AsType[*RateLimitError](err); ok {
		return rateLimitErr.Wait()
	}
	return nil
}
