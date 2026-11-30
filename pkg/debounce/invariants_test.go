// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package debounce

import (
	"slices"
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

type debounceRun struct {
	call int
	at   time.Duration
}

type throttleWindow struct {
	start, fire time.Duration
}

func throttleModel(calls []time.Duration, delay, stopAt time.Duration) ([]debounceRun, []throttleWindow) {
	var runs []debounceRun
	var windows []throttleWindow
	pending := false
	latest := 0
	var window throttleWindow
	for i, at := range calls {
		if pending && window.fire < at {
			runs = append(runs, debounceRun{call: latest, at: window.fire})
			windows = append(windows, window)
			pending = false
		}
		latest = i
		if !pending {
			pending = true
			window = throttleWindow{start: at, fire: at + delay}
		}
	}
	if pending {
		if window.fire < stopAt {
			runs = append(runs, debounceRun{call: latest, at: window.fire})
		} else {
			window.fire = stopAt
			runs = append(runs, debounceRun{call: latest, at: stopAt})
		}
		windows = append(windows, window)
	}
	return runs, windows
}

func nonDecreasingSequences(maxLen, maxOffset int) [][]int {
	var out [][]int
	var grow func(seq []int)
	grow = func(seq []int) {
		if len(seq) > 0 {
			out = append(out, slices.Clone(seq))
		}
		if len(seq) == maxLen {
			return
		}
		from := 0
		if len(seq) > 0 {
			from = seq[len(seq)-1]
		}
		for next := from; next <= maxOffset; next++ {
			grow(append(seq, next))
		}
	}
	grow(nil)
	return out
}

func TestDebouncerRunsLatestCallOnceAtFirstCallPlusDelay(t *testing.T) {
	const delay = 10*time.Millisecond + 500*time.Microsecond
	const stopAt = 30 * time.Millisecond

	for _, offsets := range nonDecreasingSequences(3, 25) {
		calls := make([]time.Duration, len(offsets))
		for i, ms := range offsets {
			calls[i] = time.Duration(ms) * time.Millisecond
		}
		wantRuns, windows := throttleModel(calls, delay, stopAt)

		synctest.Test(t, func(t *testing.T) {
			start := time.Now()
			d := New(delay)

			var mu sync.Mutex
			var gotRuns []debounceRun
			record := func(call int) func() {
				return func() {
					mu.Lock()
					gotRuns = append(gotRuns, debounceRun{call: call, at: time.Since(start)})
					mu.Unlock()
				}
			}

			next := 0
			for ms := range stopAt / time.Millisecond {
				now := ms * time.Millisecond
				time.Sleep(time.Until(start.Add(now)))
				for next < len(calls) && calls[next] == now {
					d.Do(record(next))
					next++
				}
				synctest.Wait()
				wantQueued := slices.ContainsFunc(windows, func(w throttleWindow) bool {
					return w.start <= now && now < w.fire
				})
				if got := d.Queued(); got != wantQueued {
					t.Errorf("calls %v: Queued() at %v = %v, want %v", calls, now, got, wantQueued)
				}
			}

			time.Sleep(time.Until(start.Add(stopAt)))
			d.Stop()

			mu.Lock()
			defer mu.Unlock()
			if !slices.Equal(gotRuns, wantRuns) {
				t.Errorf("calls %v: runs = %v, want %v", calls, gotRuns, wantRuns)
			}
		})
	}
}
