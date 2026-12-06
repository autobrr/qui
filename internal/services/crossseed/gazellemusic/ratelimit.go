// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package gazellemusic

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/rs/zerolog"
)

const (
	defaultCooldown      = time.Minute
	maxRetryAfterSeconds = math.MaxInt64 / int64(time.Second)
)

type RateLimitedError struct {
	Site  string
	Until time.Time
}

func (e *RateLimitedError) Error() string {
	return fmt.Sprintf("%s is rate limited until %s", e.Site, e.Until.Format(time.RFC3339))
}

func IsRateLimited(err error) bool {
	_, limited := errors.AsType[*RateLimitedError](err)
	return limited
}

type refusalAnswer struct {
	Error string          `json:"error"`
	Info  json.RawMessage `json:"info"`
}

type refusalInfo struct {
	TTL       json.Number `json:"ttl"`
	Balance   json.Number `json:"balance"`
	Total     json.Number `json:"total"`
	Overshoot json.Number `json:"overshoot"`
}

func (i refusalInfo) addCounters(event *zerolog.Event) *zerolog.Event {
	for _, counter := range []struct {
		name  string
		value json.Number
	}{{"ttl", i.TTL}, {"balance", i.Balance}, {"total", i.Total}, {"overshoot", i.Overshoot}} {
		if number, err := counter.value.Float64(); err == nil {
			event = event.Float64(counter.name, number)
		}
	}
	return event
}

type refusal struct {
	cooldown time.Duration
	info     refusalInfo
}

func parseRefusal(resp *http.Response, body []byte, now time.Time) (refusal, bool) {
	var answer refusalAnswer
	_ = json.Unmarshal(body, &answer)
	if resp.StatusCode != http.StatusTooManyRequests && !strings.EqualFold(strings.TrimSpace(answer.Error), "Rate limit exceeded") {
		return refusal{}, false
	}
	var info refusalInfo
	_ = json.Unmarshal(answer.Info, &info)
	if wait, ok := retryAfter(resp.Header.Get("Retry-After"), now); ok {
		return refusal{cooldown: wait, info: info}, true
	}
	if seconds, err := info.TTL.Float64(); err == nil && seconds > 0 && seconds <= float64(maxRetryAfterSeconds) {
		return refusal{cooldown: time.Duration(seconds * float64(time.Second)), info: info}, true
	}
	return refusal{cooldown: defaultCooldown, info: info}, true
}

func retryAfter(value string, now time.Time) (time.Duration, bool) {
	value = strings.TrimSpace(value)
	if seconds, err := strconv.ParseInt(value, 10, 64); err == nil {
		return time.Duration(seconds) * time.Second, seconds > 0 && seconds <= maxRetryAfterSeconds
	}
	if at, err := http.ParseTime(value); err == nil {
		wait := at.Sub(now)
		return wait, wait > 0
	}
	return 0, false
}
