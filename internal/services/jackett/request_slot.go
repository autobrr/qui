// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package jackett

import (
	"context"
	"fmt"
	"slices"
	"sync"
	"time"

	"github.com/rs/zerolog/log"
	"golang.org/x/sync/singleflight"

	"github.com/autobrr/qui/internal/models"
)

const defaultRequestGap = 60 * time.Second

const rateLimitRecordTimeout = 10 * time.Second

type requestKind int

const (
	requestSearch requestKind = iota
	requestCaps
	requestDirScanDownload
	requestDownload
)

func (k requestKind) scope() string {
	if k == requestDirScanDownload || k == requestDownload {
		return rateLimitScopeGrab
	}
	return rateLimitScopeQuery
}

func (k requestKind) holdsSlot(indexer *models.TorznabIndexer) bool {
	return indexer.Backend == models.TorznabBackendNative && (k == requestSearch || k == requestDirScanDownload)
}

type slotStore interface {
	RecordError(ctx context.Context, indexerID int, errorMessage, errorCode string) error
	GetDecryptedAPIKey(indexer *models.TorznabIndexer) (string, error)
	GetDecryptedBasicPassword(indexer *models.TorznabIndexer) (string, error)
}

type requestSlots struct {
	mu          sync.Mutex
	gap         time.Duration
	indexers    map[int]*slotState
	store       slotStore
	publish     func()
	onFree      func()
	watching    map[prowlarrServerKey]struct{}
	statusReads singleflight.Group
	life        context.Context
	stop        context.CancelFunc
}

type scopeWait struct {
	until time.Time
	kind  WaitKind
}

type slotState struct {
	lastAnswer  time.Time
	busy        bool
	freed       chan struct{}
	scopeWaits  map[string]scopeWait
	unavailable *unavailableInProwlarr
}

func newRequestSlots(gap time.Duration, store slotStore, publish func()) *requestSlots {
	if gap <= 0 {
		gap = defaultRequestGap
	}
	life, stop := context.WithCancel(context.Background())
	return &requestSlots{
		gap:      gap,
		indexers: make(map[int]*slotState),
		store:    store,
		publish:  publish,
		watching: make(map[prowlarrServerKey]struct{}),
		life:     life,
		stop:     stop,
	}
}

type slotTicket struct {
	slots   *requestSlots
	indexer *models.TorznabIndexer
	kind    requestKind
	holds   bool
	freed   bool
}

func (r *requestSlots) acquire(ctx context.Context, indexer *models.TorznabIndexer, kind requestKind) (*slotTicket, error) {
	for {
		r.mu.Lock()
		if err := ctx.Err(); err != nil {
			r.mu.Unlock()
			return nil, err
		}
		ticket, wait, freed, err := r.askLocked(indexer, kind, time.Now())
		r.mu.Unlock()
		if ticket != nil || err != nil {
			return ticket, err
		}

		timer := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, ctx.Err()
		case <-freed:
		case <-timer.C:
		}
		timer.Stop()
	}
}

func (r *requestSlots) setOnFree(onFree func()) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.onFree = onFree
}

func (r *requestSlots) tryAcquire(indexer *models.TorznabIndexer, kind requestKind) (*slotTicket, time.Duration, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	ticket, wait, _, err := r.askLocked(indexer, kind, time.Now())
	return ticket, wait, err
}

func (r *requestSlots) refusal(indexer *models.TorznabIndexer, kind requestKind) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.refusalLocked(indexer, kind, time.Now())
}

func (r *requestSlots) refusalLocked(indexer *models.TorznabIndexer, kind requestKind, now time.Time) error {
	scope := kind.scope()
	state := r.stateLocked(indexer.ID)
	if unavailable := state.unavailable; unavailable != nil && unavailable.until.After(now) {
		return &RateLimitError{IndexerID: indexer.ID, IndexerName: indexer.Name, Kind: WaitProwlarrUnavailable, Scope: scope, RetryAt: unavailable.until}
	}
	if wait := state.scopeWaits[scope]; wait.until.After(now) {
		return &RateLimitError{IndexerID: indexer.ID, IndexerName: indexer.Name, Kind: wait.kind, Scope: scope, RetryAt: wait.until}
	}
	return nil
}

func (r *requestSlots) askLocked(indexer *models.TorznabIndexer, kind requestKind, now time.Time) (*slotTicket, time.Duration, <-chan struct{}, error) {
	if err := r.refusalLocked(indexer, kind, now); err != nil {
		return nil, 0, nil, err
	}
	state := r.stateLocked(indexer.ID)
	if !kind.holdsSlot(indexer) {
		return &slotTicket{slots: r, indexer: indexer, kind: kind}, 0, nil, nil
	}
	if state.busy {
		return nil, r.gap, state.freed, nil
	}
	if !state.lastAnswer.IsZero() {
		if next := state.lastAnswer.Add(r.gap); next.After(now) {
			return nil, next.Sub(now), nil, nil
		}
	}
	state.busy = true
	state.freed = make(chan struct{})
	return &slotTicket{slots: r, indexer: indexer, kind: kind, holds: true}, 0, nil, nil
}

func (r *requestSlots) stateLocked(indexerID int) *slotState {
	state, ok := r.indexers[indexerID]
	if !ok {
		state = &slotState{scopeWaits: make(map[string]scopeWait)}
		r.indexers[indexerID] = state
	}
	return state
}

func (t *slotTicket) done(ctx context.Context, err error) error {
	r := t.slots
	retryAfter, rateLimited := detectRateLimit(err)

	r.mu.Lock()
	now := time.Now()
	state := r.stateLocked(t.indexer.ID)
	freedSlot := t.holds && !t.freed
	if freedSlot {
		t.freed = true
		state.busy = false
		state.lastAnswer = now
		close(state.freed)
	}
	scope, retryAt := t.kind.scope(), now.Add(retryAfter)
	if rateLimited {
		state.hold(scope, retryAt, WaitRateLimit)
	}
	onFree := r.onFree
	r.mu.Unlock()

	if freedSlot && onFree != nil {
		onFree()
	}
	if !rateLimited {
		return err
	}
	return r.applyRateLimit(ctx, t.indexer, scope, retryAt, retryAfter, err)
}

func (r *requestSlots) applyRateLimit(ctx context.Context, indexer *models.TorznabIndexer, scope string, retryAt time.Time, retryAfter time.Duration, cause error) *RateLimitError {
	kind := WaitRateLimit
	if indexer.Backend == models.TorznabBackendProwlarr {
		var unavailable *RateLimitError
		if kind, unavailable = r.prowlarrWaitKind(ctx, indexer, scope); unavailable != nil {
			return unavailable
		}
	}
	retryAt, kind = r.holdScope(indexer.ID, scope, retryAt, kind)
	return r.recordRateLimit(ctx, indexer, kind, scope, retryAfter, retryAt, cause)
}

func (r *requestSlots) holdScope(indexerID int, scope string, until time.Time, kind WaitKind) (time.Time, WaitKind) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.stateLocked(indexerID).hold(scope, until, kind)
}

func (s *slotState) hold(scope string, until time.Time, kind WaitKind) (time.Time, WaitKind) {
	if wait := s.scopeWaits[scope]; wait.until.After(until) {
		return wait.until, wait.kind
	}
	s.scopeWaits[scope] = scopeWait{until: until, kind: kind}
	return until, kind
}

func (r *requestSlots) recordRateLimit(ctx context.Context, indexer *models.TorznabIndexer, kind WaitKind, scope string, retryAfter time.Duration, retryAt time.Time, cause error) *RateLimitError {
	localRetryAt := retryAt.In(time.Local)
	r.recordIndexerError(ctx, indexer, fmt.Sprintf("Rate limit triggered for %s %s requests until %s", indexer.Name, scope, localRetryAt.Format(time.RFC3339)), "rate_limit")

	log.Warn().
		Int("indexer_id", indexer.ID).
		Str("indexer", indexer.Name).
		Str("kind", string(kind)).
		Str("scope", scope).
		Dur("retry_after", retryAfter).
		Time("retry_at", localRetryAt).
		Err(cause).
		Msg("Rate limit applied to indexer")

	if r.publish != nil {
		r.publish()
	}

	return &RateLimitError{IndexerID: indexer.ID, IndexerName: indexer.Name, Kind: kind, Scope: scope, RetryAt: retryAt}
}

func (r *requestSlots) recordIndexerError(ctx context.Context, indexer *models.TorznabIndexer, message, code string) {
	if r.store == nil {
		return
	}
	recordCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), rateLimitRecordTimeout)
	go func() {
		defer cancel()
		if err := r.store.RecordError(recordCtx, indexer.ID, message, code); err != nil {
			log.Debug().Err(err).Int("indexer_id", indexer.ID).Str("code", code).Msg("Failed to record indexer wait error")
		}
	}()
}

type indexerWaitRow struct {
	indexerID int
	kind      WaitKind
	scopes    []string
	until     time.Time
}

func (r *requestSlots) waits() []indexerWaitRow {
	r.mu.Lock()
	defer r.mu.Unlock()

	now := time.Now()
	var rows []indexerWaitRow
	for indexerID, state := range r.indexers {
		if unavailable := state.unavailable; unavailable != nil && unavailable.until.After(now) {
			rows = append(rows, indexerWaitRow{indexerID: indexerID, kind: WaitProwlarrUnavailable, scopes: []string{rateLimitScopeQuery, rateLimitScopeGrab}, until: unavailable.until})
			continue
		}
		first := len(rows)
		for _, scope := range []string{rateLimitScopeQuery, rateLimitScopeGrab} {
			wait := state.scopeWaits[scope]
			if !wait.until.After(now) {
				continue
			}
			if i := slices.IndexFunc(rows[first:], func(row indexerWaitRow) bool { return row.kind == wait.kind }); i >= 0 {
				row := &rows[first+i]
				row.scopes = append(row.scopes, scope)
				row.until = maxTime(row.until, wait.until)
				continue
			}
			rows = append(rows, indexerWaitRow{indexerID: indexerID, kind: wait.kind, scopes: []string{scope}, until: wait.until})
		}
	}
	return rows
}

func maxTime(a, b time.Time) time.Time {
	if b.After(a) {
		return b
	}
	return a
}
