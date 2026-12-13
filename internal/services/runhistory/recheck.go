// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package runhistory

import (
	"context"
	"sync"
	"sync/atomic"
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
	r.rechecks.save(ctx, seq, status, missing, 0)
}

type recheckWriter struct {
	history *History
	kind    Kind
	runID   int64
	refresh atomic.Bool
	warn    sync.Once
}

func (w *recheckWriter) save(ctx context.Context, seq int64, status RecheckStatus, missing int64, attempt int) {
	parent := ctx
	if attempt <= len(lastSaveRetryWaits) {
		parent = context.WithoutCancel(ctx)
	} else if ctx.Err() != nil {
		return
	}
	saveCtx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()
	if err := w.history.store.FinishRecheck(saveCtx, w.kind.store(), w.runID, seq, string(status), missing); err != nil {
		wait := time.Minute
		switch {
		case attempt < len(lastSaveRetryWaits):
			wait = lastSaveRetryWaits[attempt]
		case ctx.Err() != nil:
			return
		default:
			w.warn.Do(func() {
				log.Warn().Err(err).Str("kind", string(w.kind)).Int64("runID", w.runID).
					Msg("Failed to save cross-seed recheck results, will retry once a minute")
			})
		}
		time.AfterFunc(wait, func() {
			w.save(ctx, seq, status, missing, attempt+1)
		})
		return
	}
	if !w.refresh.Swap(true) {
		time.AfterFunc(flushEvery, func() {
			w.refresh.Store(false)
			w.history.publisher.Publish(activity.Event{Kind: activity.KindRunResults, ResourceID: liveID(w.kind, w.runID) + ":recheck"})
		})
	}
}

func (h *History) InterruptRechecks(ctx context.Context) error {
	return h.store.InterruptRechecks(ctx)
}
