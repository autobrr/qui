// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package gazellemusic

import (
	"context"
	"fmt"
	"time"

	"golang.org/x/time/rate"
)

type RequestSlots struct {
	bySite map[string]*rate.Limiter
}

func NewRequestSlots() *RequestSlots {
	return newRequestSlots(func(site Site) rate.Limit {
		return rate.Every(time.Duration(site.RatePeriod) * time.Second / time.Duration(site.RateLimit))
	})
}

func NewUnpacedRequestSlots() *RequestSlots {
	return newRequestSlots(func(Site) rate.Limit { return rate.Inf })
}

func newRequestSlots(pace func(Site) rate.Limit) *RequestSlots {
	slots := &RequestSlots{bySite: map[string]*rate.Limiter{}}
	for _, site := range Sites() {
		slots.bySite[site.Host] = rate.NewLimiter(pace(site), 1)
	}
	return slots
}

func (s *RequestSlots) take(ctx context.Context, host string) error {
	if err := s.bySite[host].Wait(ctx); err != nil {
		if ctx.Err() == nil {
			err = fmt.Errorf("%w: %w", context.DeadlineExceeded, err)
		}
		return fmt.Errorf("rate limit wait failed: %w", err)
	}
	return nil
}
