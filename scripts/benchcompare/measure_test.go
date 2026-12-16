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

type fakeRun struct {
	took  time.Duration
	value func(s side, n int) string
	err   error
	calls int
}

type fakeRunner map[bench]*fakeRun

func (f fakeRunner) run(ctx context.Context, s side, b bench, _ string) (samples, error) {
	fake := f[b]
	fake.calls++
	select {
	case <-ctx.Done():
		return samples{}, ctx.Err()
	case <-time.After(fake.took):
	}
	if fake.value == nil {
		return samples{}, fake.err
	}
	got, _ := readSamples([]byte(fake.value(s, fake.calls)), 1)
	return got, fake.err
}

func (f fakeRunner) meter() meter {
	return meter{config: tableLimits(), want: 10, run: f.run, progress: io.Discard}
}

func steady(name string, before, after time.Duration) func(side, int) string {
	return func(s side, _ int) string {
		took := before
		if s == head {
			took = after
		}
		return fmt.Sprintf("Benchmark%s 1 %d ns/op\n", name, took.Nanoseconds())
	}
}

func labelsByName(results []*result) map[string]label {
	got := map[string]label{}
	for _, r := range results {
		for _, row := range tableLimits().judge(r) {
			got[row.name] = row.label
		}
	}
	return got
}

func TestRunStopsAtItsTimeLimit(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		quick, slow, late := bench{"a", "BenchmarkQuick"}, bench{"a", "BenchmarkSlow"}, bench{"a", "BenchmarkLate"}
		runner := fakeRunner{
			quick: {took: time.Second, value: steady("Quick", time.Millisecond, 2*time.Millisecond)},
			slow:  {took: time.Minute, value: steady("Slow", time.Minute, time.Minute)},
			late:  {took: time.Second, value: steady("Late", time.Millisecond, time.Millisecond)},
		}
		ctx, cancel := context.WithTimeout(t.Context(), 15*time.Minute)
		defer cancel()
		started := time.Now()
		results := runner.meter().measure(ctx, []bench{quick, slow, late})
		assert.Equal(t, 15*time.Minute, time.Since(started))
		assert.Equal(t, map[string]label{"BenchmarkQuick": look, "BenchmarkSlow": cantTell, "BenchmarkLate": cantTell}, labelsByName(results))
		assert.Equal(t, []bench{slow, late}, skipped(results))
	})
}

func TestLongOperationGetsMoreRunsUntilTheyAgree(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		long := bench{"a", "BenchmarkLong"}
		runner := fakeRunner{long: {took: time.Second, value: func(_ side, n int) string {
			wobble := 60 * time.Millisecond
			if n > 20 {
				wobble = time.Millisecond
			}
			return fmt.Sprintf("BenchmarkLong 1 %d ns/op\n", (2*time.Second + time.Duration((n-1)/2%2)*wobble).Nanoseconds())
		}}}
		ctx, cancel := context.WithTimeout(t.Context(), 15*time.Minute)
		defer cancel()
		results := runner.meter().measure(ctx, []bench{long})
		require.NoError(t, ctx.Err())
		assert.Greater(t, runner[long].calls, 20)
		assert.Equal(t, map[string]label{"BenchmarkLong": ok}, labelsByName(results))
	})
}

func TestLongOperationThatNeverAgreesUsesTheWholeTime(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		long, quick := bench{"a", "BenchmarkLong"}, bench{"a", "BenchmarkQuick"}
		runner := fakeRunner{
			long: {took: time.Second, value: func(_ side, n int) string {
				return fmt.Sprintf("BenchmarkLong 1 %d ns/op\n", (2*time.Second + time.Duration((n-1)/2%2)*100*time.Millisecond).Nanoseconds())
			}},
			quick: {took: time.Second, value: steady("Quick", time.Millisecond, time.Millisecond)},
		}
		ctx, cancel := context.WithTimeout(t.Context(), 15*time.Minute)
		defer cancel()
		results := runner.meter().measure(ctx, []bench{long, quick})
		require.ErrorIs(t, ctx.Err(), context.DeadlineExceeded)
		assert.Equal(t, map[string]label{"BenchmarkLong": cantTell, "BenchmarkQuick": ok}, labelsByName(results))
		assert.Empty(t, skipped(results))
	})
}

func TestBrokenBenchmarkCannotTell(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		broken, fine := bench{"a", "BenchmarkBroken"}, bench{"a", "BenchmarkFine"}
		runner := fakeRunner{
			broken: {took: time.Second, err: errors.New("exit status 1")},
			fine:   {took: time.Second, value: steady("Fine", time.Millisecond, time.Millisecond)},
		}
		results := runner.meter().measure(t.Context(), []bench{broken, fine})
		assert.Equal(t, map[string]label{"BenchmarkBroken": cantTell, "BenchmarkFine": ok}, labelsByName(results))
		assert.Equal(t, 1, runner[broken].calls)
		assert.Empty(t, skipped(results))
	})
}

func TestRunThatFailsNowAndThenSaysSo(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		flaky := bench{"a", "BenchmarkFlaky"}
		runner := fakeRunner{flaky: {took: time.Second, err: errors.New("exit status 1"), value: func(s side, n int) string {
			if s == head && n == 2 {
				return "BenchmarkFlaky/other 1 5 ns/op\n"
			}
			return "BenchmarkFlaky/other 1 5 ns/op\nBenchmarkFlaky/slow 1 5 ns/op\n"
		}}}
		results := runner.meter().measure(t.Context(), []bench{flaky})
		assert.Equal(t, map[string]label{"BenchmarkFlaky/other": ok, "BenchmarkFlaky/slow": cantTell}, labelsByName(results))
		for _, row := range tableLimits().judge(results[0]) {
			if row.name == "BenchmarkFlaky/slow" {
				assert.Contains(t, row.reason, "it fails on")
			}
		}
	})
}

func TestPartOfABenchmarkThatAlwaysFailsIsNotLost(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		partly := bench{"a", "BenchmarkPartly"}
		runner := fakeRunner{partly: {took: time.Second, err: errors.New("no rows"), value: steady("Partly/fine", time.Millisecond, time.Millisecond)}}
		results := runner.meter().measure(t.Context(), []bench{partly})
		assert.Equal(t, map[string]label{"BenchmarkPartly/fine": ok, "BenchmarkPartly": cantTell}, labelsByName(results))
	})
}

func TestReasonsOfAnUnfinishedBenchmark(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		flaky := bench{"a", "BenchmarkFlaky"}
		fails := fakeRunner{flaky: {took: time.Minute, err: errors.New("too slow"), value: steady("Flaky/part", time.Second, time.Second)}}
		ctx, cancel := context.WithTimeout(t.Context(), 15*time.Minute)
		defer cancel()
		reasons := map[string]string{}
		for _, row := range tableLimits().judge(fails.meter().measure(ctx, []bench{flaky})[0]) {
			reasons[row.name] = row.reason
		}
		assert.Equal(t, map[string]string{"BenchmarkFlaky/part": "stopped after 7 of 10 runs", "BenchmarkFlaky": "it fails on the starting point: too slow"}, reasons)
	})
}

func TestLaterProblemIsTheReason(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		flaky := bench{"a", "BenchmarkFlaky"}
		m := fakeRunner{}.meter()
		calls := 0
		m.run = func(context.Context, side, bench, string) (samples, error) {
			if calls++; calls == 5 {
				return samples{}, errors.New("one run takes too long")
			}
			got, _ := readSamples([]byte("BenchmarkFlaky/part 1 5 ns/op\n"), 1)
			return got, errors.New("too slow")
		}
		rows := tableLimits().judge(m.measure(t.Context(), []bench{flaky})[0])
		assert.Len(t, rows, 1)
		assert.Contains(t, rows[0].reason, "one run takes too long")
	})
}

func TestRerunsOfANoisyPartKeepTheFailuresOfTheWholeRuns(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		mixed := bench{"a", "BenchmarkMixed"}
		m := fakeRunner{}.meter()
		calls := 0
		m.run = func(ctx context.Context, s side, _ bench, pattern string) (samples, error) {
			calls++
			select {
			case <-ctx.Done():
				return samples{}, ctx.Err()
			case <-time.After(time.Second):
			}
			noisy := fmt.Sprintf("BenchmarkMixed/noisy 1 %d ns/op\n", time.Duration(1+calls%2)*time.Second)
			if pattern != exactly(mixed.name) {
				return readSamples([]byte(noisy), 1)
			}
			got, _ := readSamples([]byte(noisy), 1)
			if s == head {
				return got, errors.New("BenchmarkMixed/new fails")
			}
			return got, nil
		}
		ctx, cancel := context.WithTimeout(t.Context(), 10*time.Minute)
		defer cancel()
		r := m.measure(ctx, []bench{mixed})[0]
		assert.Greater(t, calls, 4*m.want)
		assert.True(t, r.broken())
	})
}

func TestOneFailedRunWithoutResultIsCountedAndTheRunsGoOn(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		plain := bench{"a", "BenchmarkPlain"}
		m := fakeRunner{}.meter()
		calls := 0
		m.run = func(context.Context, side, bench, string) (samples, error) {
			if calls++; calls == 3 {
				return samples{}, runError("plain_test.go:9: a check takes 11ms, want under 10ms")
			}
			return readSamples([]byte("BenchmarkPlain 1 5 ns/op\n"), 1)
		}
		r := m.measure(t.Context(), []bench{plain})[0]
		assert.Equal(t, 2*m.want, calls)
		assert.Equal(t, 1, r.failed[head])
		assert.False(t, r.broken())
	})
}

func TestRunsThatAlwaysFailWithoutResultTurnTheWeeklyJobRed(t *testing.T) {
	for name, fails := range map[string]func(side) bool{
		"only on the branch": func(s side) bool { return s == head },
		"on both sides":      func(side) bool { return true },
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				m := fakeRunner{}.meter()
				m.run = func(_ context.Context, s side, _ bench, _ string) (samples, error) {
					if fails(s) {
						return samples{}, runError("plain_test.go:9: no rows")
					}
					return readSamples([]byte("BenchmarkPlain 1 5 ns/op\n"), 1)
				}
				r := m.measure(t.Context(), []bench{{"a", "BenchmarkPlain"}})[0]
				assert.Equal(t, m.want, r.rounds)
				assert.True(t, r.broken())
			})
		})
	}
}

func TestBenchmarkWithMoreRunsGetsThemAndTheOthersDoNot(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		noisy, quick := bench{"a", "BenchmarkNoisy"}, bench{"a", "BenchmarkQuick"}
		runner := fakeRunner{
			noisy: {took: time.Second, value: steady("Noisy", time.Millisecond, time.Millisecond)},
			quick: {took: time.Second, value: steady("Quick", time.Millisecond, time.Millisecond)},
		}
		m := runner.meter()
		m.roundsFor = map[bench]int{noisy: 20}
		results := m.measure(t.Context(), []bench{noisy, quick})
		assert.Equal(t, 40, runner[noisy].calls)
		assert.Equal(t, 20, runner[quick].calls)
		assert.Equal(t, map[string]label{"BenchmarkNoisy": ok, "BenchmarkQuick": ok}, labelsByName(results))
		assert.Empty(t, skipped(results))
	})
}

func TestRunsFlagNeedsABenchmarkAndTenOrMoreRuns(t *testing.T) {
	o := options{}
	require.NoError(t, o.addRuns("internal/qbittorrent.BenchmarkFilteredList=20"))
	assert.Equal(t, map[bench]int{{"internal/qbittorrent", "BenchmarkFilteredList"}: 20}, o.runs)
	o.rounds, o.limit = 10, 40*time.Minute
	assert.Equal(t, time.Minute, o.runLimit(bench{"internal/qbittorrent", "BenchmarkFilteredList"}))
	assert.Equal(t, 2*time.Minute, o.runLimit(bench{"internal/qbittorrent", "BenchmarkHotSort"}))
	for _, bad := range []string{"internal/qbittorrent.BenchmarkFilteredList=9", "BenchmarkFilteredList=20", "internal/qbittorrent.BenchmarkFilteredList=x"} {
		assert.Error(t, o.addRuns(bad), bad)
	}
}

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
