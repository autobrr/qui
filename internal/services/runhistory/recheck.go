// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package runhistory

import (
	"context"
	"sync"
	"time"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models/runresultstore"
	"github.com/autobrr/qui/internal/services/activity"
)

type RecheckStatus string

const (
	Rechecking         RecheckStatus = "checking"
	Seeding            RecheckStatus = "seeding"
	Resumed            RecheckStatus = "resumed"
	Incomplete         RecheckStatus = "incomplete"
	OverBudget         RecheckStatus = "over_budget"
	ContentMismatch    RecheckStatus = "mismatch"
	AutoResumeDisabled RecheckStatus = "auto_resume_disabled"
	RecheckUnavailable RecheckStatus = "unavailable"
)

type Recheck struct {
	mu       sync.Mutex
	recorder *Recorder
	seq      int64
	status   RecheckStatus
	missing  int64
}

func (c *Recheck) attach(r *Recorder, row *runresultstore.Row) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.status != "" {
		row.Recheck, row.MissingBytes = string(c.status), c.missing
		return
	}
	row.Recheck = string(Rechecking)
	c.recorder, c.seq = r, row.Seq
}

func (c *Recheck) Finish(ctx context.Context, status RecheckStatus, missing int64) {
	if c == nil {
		return
	}
	c.mu.Lock()
	if c.status != "" {
		c.mu.Unlock()
		return
	}
	missing = max(0, missing)
	c.status, c.missing = status, missing
	r, seq := c.recorder, c.seq
	c.recorder = nil
	c.mu.Unlock()

	if r != nil {
		r.finishRecheck(ctx, seq, status, missing)
	}
}

func (r *Recorder) finishRecheck(ctx context.Context, seq int64, status RecheckStatus, missing int64) {
	r.mu.Lock()
	if len(r.pending) > 0 && seq >= r.pending[0].Seq {
		row := &r.pending[seq-r.pending[0].Seq]
		row.Recheck, row.MissingBytes = string(status), missing
		if !r.failing {
			r.mu.Unlock()
			return
		}
	}
	r.mu.Unlock()
	r.saveRecheck(context.WithoutCancel(ctx), seq, status, missing, lastSaveRetryWaits)
}

func (r *Recorder) saveRecheck(ctx context.Context, seq int64, status RecheckStatus, missing int64, waits []time.Duration) {
	saveCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := r.history.store.FinishRecheck(saveCtx, r.kind.store(), r.runID, seq, string(status), missing); err != nil {
		if len(waits) > 0 {
			time.AfterFunc(waits[0], func() {
				r.saveRecheck(ctx, seq, status, missing, waits[1:])
			})
			return
		}
		log.Warn().Err(err).Str("kind", string(r.kind)).Int64("runID", r.runID).Int64("seq", seq).Msg("Failed to save the cross-seed recheck result")
		return
	}
	r.mu.Lock()
	if r.recheckTimer == nil {
		r.recheckTimer = time.AfterFunc(flushEvery, func() {
			r.mu.Lock()
			r.recheckTimer = nil
			r.mu.Unlock()
			r.history.publisher.Publish(activity.Event{Kind: activity.KindRunResults, ResourceID: liveID(r.kind, r.runID) + ":recheck"})
		})
	}
	r.mu.Unlock()
}

func (h *History) InterruptRechecks(ctx context.Context) error {
	return h.store.InterruptRechecks(ctx)
}
