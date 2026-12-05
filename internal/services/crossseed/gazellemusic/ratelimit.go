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
	TTL json.Number `json:"ttl"`
}

func refusalCooldown(resp *http.Response, body []byte, now time.Time) (time.Duration, bool) {
	var answer refusalAnswer
	_ = json.Unmarshal(body, &answer)
	if resp.StatusCode != http.StatusTooManyRequests && !strings.EqualFold(strings.TrimSpace(answer.Error), "Rate limit exceeded") {
		return 0, false
	}
	if wait, ok := retryAfter(resp.Header.Get("Retry-After"), now); ok {
		return wait, true
	}
	var info refusalInfo
	if json.Unmarshal(answer.Info, &info) == nil {
		if seconds, err := info.TTL.Float64(); err == nil && seconds > 0 && seconds <= float64(maxRetryAfterSeconds) {
			return time.Duration(seconds * float64(time.Second)), true
		}
	}
	return defaultCooldown, true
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
