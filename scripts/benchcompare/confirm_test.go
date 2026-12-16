// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"testing"
	"testing/synctest"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestUnrepeatedLookReadsOKWithBothResults(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		jumpy := bench{"a", "BenchmarkJumpy"}
		var calls int
		var confirmSides []side
		var confirmPatterns []string
		m := meter{
			config:    tableLimits(),
			want:      10,
			roundsFor: map[bench]int{jumpy: 12},
			progress:  io.Discard,
			run: func(_ context.Context, s side, _ bench, pattern string) (samples, error) {
				calls++
				firstRounds := calls <= 24
				if !firstRounds {
					confirmSides = append(confirmSides, s)
					confirmPatterns = append(confirmPatterns, pattern)
				}
				took := time.Millisecond
				if s == head {
					if firstRounds {
						took = 1500 * time.Microsecond
					} else {
						took = 1010 * time.Microsecond
					}
				}
				return readSamples(fmt.Appendf(nil, "BenchmarkJumpy/scan 1 %d ns/op\n", took.Nanoseconds()), 1)
			},
		}

		results := m.measure(t.Context(), []bench{jumpy})
		rows := tableLimits().judgeAll(results)
		require.Len(t, rows, 1)
		assert.Equal(t, 48, calls)
		assert.Equal(t, []side{
			base, head, head, base, base, head, head, base, base, head, head, base,
			base, head, head, base, base, head, head, base, base, head, head, base,
		}, confirmSides)
		for _, p := range confirmPatterns {
			assert.Equal(t, exactly("BenchmarkJumpy/scan"), p)
		}
		assert.Equal(t, ok, rows[0].label)
		assert.Empty(t, tableLimits().failures(rows, results))
		rendered := table(rows)
		assert.Contains(t, rendered, "| OK | a.BenchmarkJumpy/scan | sec/op | 1.000ms | 1.010ms | +10.00µs (+1.0%) |")
		assert.Contains(t, rendered, "first runs read LOOK: 1.000ms to 1.500ms, +500.0µs (+50.0%)")
		assert.Contains(t, rendered, "fresh runs:")
	})
}

func TestRepeatedLookStaysLookWithBothResults(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		slow := bench{"a", "BenchmarkSlow"}
		calls := 0
		m := meter{
			config:   tableLimits(),
			want:     10,
			progress: io.Discard,
			run: func(_ context.Context, s side, _ bench, _ string) (samples, error) {
				calls++
				took := time.Millisecond
				if s == head {
					if calls <= 20 {
						took = 1200 * time.Microsecond
					} else {
						took = 1300 * time.Microsecond
					}
				}
				return readSamples(fmt.Appendf(nil, "BenchmarkSlow 1 %d ns/op\n", took.Nanoseconds()), 1)
			},
		}

		results := m.measure(t.Context(), []bench{slow})
		rows := tableLimits().judgeAll(results)
		require.Len(t, rows, 1)
		assert.Equal(t, 40, calls)
		assert.Equal(t, look, rows[0].label)
		assert.Len(t, tableLimits().failures(rows, results), 1)
		rendered := table(rows)
		assert.Contains(t, rendered, "| LOOK | a.BenchmarkSlow | sec/op | 1.000ms | 1.300ms | +300.0µs (+30.0%) |")
		assert.Contains(t, rendered, "confirmed LOOK; first runs: 1.000ms to 1.200ms, +200.0µs (+20.0%)")
		assert.Contains(t, rendered, "fresh runs:")
	})
}

func TestTimeoutDuringConfirmationKeepsLook(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		slow := bench{"a", "BenchmarkSlow"}
		calls := 0
		m := meter{
			config:   tableLimits(),
			want:     10,
			progress: io.Discard,
			run: func(ctx context.Context, s side, _ bench, _ string) (samples, error) {
				calls++
				select {
				case <-ctx.Done():
					return samples{}, ctx.Err()
				case <-time.After(time.Second):
				}
				took := time.Millisecond
				if s == head && calls <= 20 {
					took = 1500 * time.Microsecond
				}
				return readSamples(fmt.Appendf(nil, "BenchmarkSlow 1 %d ns/op\n", took.Nanoseconds()), 1)
			},
		}

		ctx, cancel := context.WithTimeout(t.Context(), 28*time.Second+500*time.Millisecond)
		defer cancel()
		results := m.measure(ctx, []bench{slow})
		rows := tableLimits().judgeAll(results)
		require.Len(t, rows, 1)
		assert.Equal(t, look, rows[0].label)
		assert.Len(t, tableLimits().failures(rows, results), 1)
		assert.Contains(t, rows[0].reason, "confirmation stopped after 4 of 10 runs")
		rendered := table(rows)
		assert.Contains(t, rendered, "| LOOK | a.BenchmarkSlow | sec/op | 1.000ms | 1.500ms | +500.0µs (+50.0%) |")
		assert.Contains(t, rendered, "confirmation stopped after 4 of 10 runs")
	})
}

func TestNoisyConfirmationGetsExtraRoundsWithoutPooling(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		long := bench{"a", "BenchmarkLong"}
		calls := 0
		m := meter{
			config:   tableLimits(),
			want:     10,
			progress: io.Discard,
			run: func(_ context.Context, s side, _ bench, _ string) (samples, error) {
				calls++
				if calls <= 20 {
					took := 2 * time.Second
					if s == head {
						took = 2500 * time.Millisecond
					}
					return readSamples(fmt.Appendf(nil, "BenchmarkLong 1 %d ns/op\n", took.Nanoseconds()), 1)
				}
				wobble := 60 * time.Millisecond
				if calls > 40 {
					wobble = time.Millisecond
				}
				took := 2*time.Second + time.Duration((calls-21)/2%2)*wobble
				return readSamples(fmt.Appendf(nil, "BenchmarkLong 1 %d ns/op\n", took.Nanoseconds()), 1)
			},
		}

		ctx, cancel := context.WithTimeout(t.Context(), 15*time.Minute)
		defer cancel()
		results := m.measure(ctx, []bench{long})
		require.NoError(t, ctx.Err())
		assert.Greater(t, calls, 40)
		rows := tableLimits().judgeAll(results)
		require.Len(t, rows, 1)
		assert.Equal(t, ok, rows[0].label)
		assert.Contains(t, rows[0].reason, "first runs read LOOK: 2.000s to 2.500s, +500.0ms (+25.0%)")
	})
}

func TestConfirmationFailureKeepsLookAndStops(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		slow := bench{"a", "BenchmarkSlow"}
		calls := 0
		m := meter{
			config:   tableLimits(),
			want:     10,
			progress: io.Discard,
			run: func(_ context.Context, s side, _ bench, _ string) (samples, error) {
				calls++
				if calls > 20 {
					return samples{}, errors.New("one run takes too long")
				}
				took := time.Millisecond
				if s == head {
					took = 1500 * time.Microsecond
				}
				return readSamples(fmt.Appendf(nil, "BenchmarkSlow 1 %d ns/op\n", took.Nanoseconds()), 1)
			},
		}

		results := m.measure(t.Context(), []bench{slow})
		rows := tableLimits().judgeAll(results)
		require.Len(t, rows, 1)
		assert.Equal(t, 21, calls)
		assert.Equal(t, look, rows[0].label)
		assert.Contains(t, rows[0].reason, "confirmation failed: it fails on the starting point: one run takes too long")
	})
}

func TestConfirmationRunErrorAfterSamplesKeepsLook(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		slow := bench{"a", "BenchmarkSlow"}
		calls := 0
		m := meter{
			config:   tableLimits(),
			want:     10,
			progress: io.Discard,
			run: func(_ context.Context, s side, _ bench, _ string) (samples, error) {
				calls++
				took := time.Millisecond
				if s == head && calls <= 20 {
					took = 1500 * time.Microsecond
				}
				got, err := readSamples(fmt.Appendf(nil, "BenchmarkSlow 1 %d ns/op\n", took.Nanoseconds()), 1)
				require.NoError(t, err)
				if calls == 40 {
					return got, runError("cleanup panic")
				}
				return got, nil
			},
		}

		results := m.measure(t.Context(), []bench{slow})
		rows := tableLimits().judgeAll(results)
		require.Len(t, rows, 1)
		assert.Equal(t, 40, calls)
		assert.Equal(t, look, rows[0].label)
		assert.Len(t, tableLimits().failures(rows, results), 1)
		assert.Contains(t, rows[0].reason, "confirmation failed: it fails on the starting point: cleanup panic")
		rendered := table(rows)
		assert.Contains(t, rendered, "| LOOK | a.BenchmarkSlow | sec/op | 1.000ms | 1.500ms | +500.0µs (+50.0%) |")
		assert.Contains(t, rendered, "confirmation failed: it fails on the starting point: cleanup panic")
	})
}

func TestConfirmedLookSurvivesExtraRoundsForAnotherMetric(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		mix := bench{"a", "BenchmarkMix"}
		const mib = 1 << 20
		calls := 0
		m := meter{
			config:   tableLimits(),
			want:     10,
			progress: io.Discard,
			run: func(_ context.Context, s side, _ bench, _ string) (samples, error) {
				calls++
				took := time.Millisecond
				mem := 384 * mib
				kept := 10 * mib
				switch {
				case calls <= 20:
					if s == head {
						took = 1500 * time.Microsecond
						kept = 12 * mib
					}
					if (calls-1)/2%2 == 0 {
						mem = 256 * mib
					} else {
						mem = 512 * mib
					}
				case calls <= 40:
					if s == head {
						took = 1400 * time.Microsecond
					}
				default:
					if s == head {
						took = 500 * time.Microsecond
					}
				}
				return readSamples(fmt.Appendf(nil, "BenchmarkMix 1 %d ns/op %d B/op %d kept-B\n", took.Nanoseconds(), mem, kept), 1)
			},
		}

		ctx, cancel := context.WithTimeout(t.Context(), 15*time.Minute)
		defer cancel()
		results := m.measure(ctx, []bench{mix})
		require.NoError(t, ctx.Err())
		assert.Greater(t, calls, 40)
		rows := tableLimits().judgeAll(results)
		byUnit := map[string]row{}
		for _, r := range rows {
			byUnit[r.unit] = r
		}
		require.Len(t, byUnit, 3)
		assert.Equal(t, ok, byUnit["B/op"].label)
		assert.Equal(t, ok, byUnit["kept-B"].label)
		assert.Equal(t, look, byUnit["sec/op"].label)
		assert.Len(t, tableLimits().failures(rows, results), 1)
		rendered := table(rows)
		assert.Contains(t, rendered, "| OK | a.BenchmarkMix | kept-B | 10.00MiB | 10.00MiB | +0 (+0.0%) | first runs read LOOK: 10.00MiB to 12.00MiB")
		assert.Contains(t, rendered, "| LOOK | a.BenchmarkMix | sec/op | 1.000ms | 1.400ms | +400.0µs (+40.0%) |")
		assert.Contains(t, rendered, "confirmed LOOK; first runs: 1.000ms to 1.500ms, +500.0µs (+50.0%)")
		assert.NotContains(t, rendered, "first runs: 1.000ms to 1.400ms")
	})
}
