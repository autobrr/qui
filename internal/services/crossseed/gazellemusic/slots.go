// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package gazellemusic

import (
	"context"
	"fmt"
	"math"
	"slices"
	"sync"
	"time"
)

const waitWithinDeadline = time.Duration(math.MaxInt64)

type RequestSlots struct {
	bySite map[string]*siteSlot
}

type siteSlot struct {
	name string
	pace requestPace

	mu          sync.Mutex
	queue       []slotTicket
	issued      uint64
	sent        []sentRequest
	cooldownEnd time.Time
	changed     chan struct{}
}

type slotTicket struct {
	id   uint64
	cost int64
}

type sentRequest struct {
	at   time.Time
	cost int64
}

type requestPace struct {
	interval time.Duration
	budget   *weightedBudget
}

type weightedBudget struct {
	period      time.Duration
	arrivalSkew time.Duration
	units       int64
	weight      func(apiAction) int64
}

func (b *weightedBudget) freedAt(request sentRequest) time.Time {
	return request.at.Add(b.period + b.arrivalSkew)
}

func (p requestPace) cost(action apiAction) int64 {
	if p.budget == nil {
		return 0
	}
	return p.budget.weight(action)
}

func (p requestPace) waitAfter(cost int64) time.Duration {
	if p.budget == nil {
		return p.interval
	}
	return max(p.interval, time.Duration((int64(p.budget.period)*cost+p.budget.units-1)/p.budget.units))
}

func (p requestPace) inBudgetPeriod(sent []sentRequest, at time.Time) []sentRequest {
	if p.budget == nil {
		return sent[:0]
	}
	for len(sent) > 0 && !p.budget.freedAt(sent[0]).After(at) {
		sent = sent[1:]
	}
	return sent
}

func (p requestPace) turnOfLast(sent []sentRequest, queue []slotTicket, from time.Time) time.Time {
	sent = slices.Clone(sent)
	at := from
	for _, next := range queue {
		if n := len(sent); n > 0 {
			at = later(at, sent[n-1].at.Add(p.waitAfter(sent[n-1].cost)))
		}
		for {
			sent = p.inBudgetPeriod(sent, at)
			spent := next.cost
			for _, request := range sent {
				spent += request.cost
			}
			if len(sent) == 0 || spent <= p.budget.units {
				break
			}
			at = p.budget.freedAt(sent[0])
		}
		sent = append(sent, sentRequest{at: at, cost: next.cost})
	}
	return at
}

func NewRequestSlots() *RequestSlots {
	return newRequestSlots(func(site Site) requestPace { return site.pace })
}

func (site Site) LookupPace() time.Duration {
	return site.pace.waitAfter(site.pace.cost(actionTorrent)) + site.pace.waitAfter(site.pace.cost(actionBrowse))
}

func NewUnpacedRequestSlots() *RequestSlots {
	return newRequestSlots(func(Site) requestPace { return requestPace{} })
}

func NewRequestSlotsEvery(interval time.Duration) *RequestSlots {
	return newRequestSlots(func(Site) requestPace { return requestPace{interval: interval} })
}

func newRequestSlots(pace func(Site) requestPace) *RequestSlots {
	slots := &RequestSlots{bySite: map[string]*siteSlot{}}
	for _, site := range Sites() {
		slots.bySite[site.Host] = &siteSlot{name: site.ShortName, pace: pace(site), changed: make(chan struct{})}
	}
	return slots
}

func (s *RequestSlots) take(ctx context.Context, host string, action apiAction, cooldownWait time.Duration) error {
	return s.bySite[host].take(ctx, action, cooldownWait)
}

func (s *RequestSlots) browseFollowUpReserve(host string) time.Duration {
	slot := s.bySite[host]
	return 2*slot.pace.waitAfter(slot.pace.cost(actionBrowse)) + slot.pace.waitAfter(slot.pace.cost(actionTorrent))
}

func (s *RequestSlots) CooldownEnd(hosts []string) time.Time {
	var end time.Time
	for _, host := range hosts {
		slot := s.bySite[host]
		slot.mu.Lock()
		end = later(end, slot.cooldownEnd)
		slot.mu.Unlock()
	}
	return end
}

func (s *RequestSlots) refuse(host string, cooldown time.Duration) *RateLimitedError {
	return s.bySite[host].refuse(cooldown)
}

func (s *siteSlot) take(ctx context.Context, action apiAction, cooldownWait time.Duration) error {
	s.mu.Lock()
	s.issued++
	ticket := slotTicket{id: s.issued, cost: s.pace.cost(action)}
	s.queue = append(s.queue, ticket)
	s.mu.Unlock()
	for {
		s.mu.Lock()
		turn, err := s.turn(ctx, ticket.id, cooldownWait)
		if err != nil {
			s.leave(ticket.id)
			s.mu.Unlock()
			return err
		}
		now := time.Now()
		head := s.queue[0].id == ticket.id
		if head && !turn.After(now) {
			s.sent = append(s.pace.inBudgetPeriod(s.sent, now), sentRequest{at: now, cost: ticket.cost})
			s.leave(ticket.id)
			s.mu.Unlock()
			return nil
		}
		changed := s.changed
		s.mu.Unlock()

		var timer *time.Timer
		var due <-chan time.Time
		if head {
			timer = time.NewTimer(turn.Sub(now))
			due = timer.C
		}
		select {
		case <-ctx.Done():
			s.mu.Lock()
			s.leave(ticket.id)
			s.mu.Unlock()
			return fmt.Errorf("rate limit wait failed: %w", ctx.Err())
		case <-changed:
		case <-due:
		}
		if timer != nil {
			timer.Stop()
		}
	}
}

func (s *siteSlot) turn(ctx context.Context, ticket uint64, cooldownWait time.Duration) (time.Time, error) {
	now := time.Now()
	deadline, hasDeadline := ctx.Deadline()
	upToTicket := s.queue[:slices.IndexFunc(s.queue, func(t slotTicket) bool { return t.id == ticket })+1]
	turn := s.pace.turnOfLast(s.sent, upToTicket, now)
	if s.cooldownEnd.After(turn) && (s.cooldownEnd.Sub(now) > cooldownWait || (hasDeadline && !s.cooldownEnd.Before(deadline))) {
		return time.Time{}, &RateLimitedError{Site: s.name, Until: s.cooldownEnd}
	}
	if s.cooldownEnd.After(now) {
		turn = s.pace.turnOfLast(s.sent, upToTicket, s.cooldownEnd)
	}
	if hasDeadline && turn.After(deadline) {
		return time.Time{}, fmt.Errorf("rate limit wait failed: %w: the turn at %s comes after the deadline", context.DeadlineExceeded, turn.Format(time.RFC3339))
	}
	return turn, nil
}

func (s *siteSlot) leave(ticket uint64) {
	s.queue = slices.DeleteFunc(s.queue, func(t slotTicket) bool { return t.id == ticket })
	s.notify()
}

func (s *siteSlot) refuse(cooldown time.Duration) *RateLimitedError {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cooldownEnd = later(s.cooldownEnd, time.Now().Add(cooldown))
	s.notify()
	return &RateLimitedError{Site: s.name, Until: s.cooldownEnd}
}

func (s *siteSlot) notify() {
	close(s.changed)
	s.changed = make(chan struct{})
}

func later(a, b time.Time) time.Time {
	if b.After(a) {
		return b
	}
	return a
}
