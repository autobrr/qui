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
	name     string
	interval time.Duration

	mu          sync.Mutex
	queue       []uint64
	issued      uint64
	lastSent    time.Time
	cooldownEnd time.Time
	changed     chan struct{}
}

func NewRequestSlots() *RequestSlots {
	return newRequestSlots(Site.RequestInterval)
}

func (site Site) RequestInterval() time.Duration {
	period := time.Duration(site.RatePeriod) * time.Second
	limit := time.Duration(site.RateLimit)
	return (period + limit - 1) / limit
}

func NewUnpacedRequestSlots() *RequestSlots {
	return newRequestSlots(func(Site) time.Duration { return 0 })
}

func NewRequestSlotsEvery(interval time.Duration) *RequestSlots {
	return newRequestSlots(func(Site) time.Duration { return interval })
}

func newRequestSlots(interval func(Site) time.Duration) *RequestSlots {
	slots := &RequestSlots{bySite: map[string]*siteSlot{}}
	for _, site := range Sites() {
		slots.bySite[site.Host] = &siteSlot{name: site.ShortName, interval: interval(site), changed: make(chan struct{})}
	}
	return slots
}

func (s *RequestSlots) take(ctx context.Context, host string, cooldownWait time.Duration) error {
	return s.bySite[host].take(ctx, cooldownWait)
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

func (s *siteSlot) take(ctx context.Context, cooldownWait time.Duration) error {
	s.mu.Lock()
	s.issued++
	ticket := s.issued
	s.queue = append(s.queue, ticket)
	s.mu.Unlock()
	for {
		s.mu.Lock()
		turn, err := s.turn(ctx, ticket, cooldownWait)
		if err != nil {
			s.leave(ticket)
			s.mu.Unlock()
			return err
		}
		now := time.Now()
		head := s.queue[0] == ticket
		if head && !turn.After(now) {
			s.lastSent = now
			s.leave(ticket)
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
			s.leave(ticket)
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
	ahead := time.Duration(slices.Index(s.queue, ticket)) * s.interval
	start := later(now, s.lastSent.Add(s.interval))
	if s.cooldownEnd.After(start.Add(ahead)) && (s.cooldownEnd.Sub(now) > cooldownWait || (hasDeadline && !s.cooldownEnd.Before(deadline))) {
		return time.Time{}, &RateLimitedError{Site: s.name, Until: s.cooldownEnd}
	}
	turn := later(start, s.cooldownEnd).Add(ahead)
	if hasDeadline && turn.After(deadline) {
		return time.Time{}, fmt.Errorf("rate limit wait failed: %w: the turn at %s comes after the deadline", context.DeadlineExceeded, turn.Format(time.RFC3339))
	}
	return turn, nil
}

func (s *siteSlot) leave(ticket uint64) {
	s.queue = slices.DeleteFunc(s.queue, func(t uint64) bool { return t == ticket })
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
