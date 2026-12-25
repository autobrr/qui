// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"context"
	"errors"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestCompareMeasuresTheChangeAndLeavesNoWorktree(t *testing.T) {
	r := newTestRepo(t)
	slow := strings.Replace(sumTest, "Add(n)", "Add(n)\n\t\tb.ReportMetric(Cost, \"ns/op\")", 1)
	r.write("sum/sum.go", sumCode)
	r.write("sum/cost.go", "package sum\n\nconst Cost = 1e9\n")
	r.write("sum/sum_test.go", slow)
	r.write(configPath, driftLimits)
	r.commit("start")
	r.do("switch", "-q", "-c", "change")
	r.write("sum/cost.go", "package sum\n\nconst Cost = 1.2e9\n")
	r.write("sum/lone.go", "package sum\n\nfunc Lone() int { return 1 }\n")

	o := options{cache: t.TempDir(), rounds: 6, benchtime: time.Microsecond, limit: time.Hour, progress: io.Discard}
	got := compared(t.Context(), t, r, o)
	assert.Contains(t, got.report, "| LOOK | sum.BenchmarkAdd | sec/op | 1.000s | 1.200s | +200.0ms (+20.0%) |")
	assert.Contains(t, got.report, "with uncommitted changes against its merge base")
	assert.Contains(t, got.report, "Changed code that no benchmark covers:\n\n- sum/lone.go: Lone (3)\n")
	want := "sum.BenchmarkAdd sec/op: 1.000s at the merge base, 1.200s on the branch, +200.0ms (+20.0%). Its limit is 10% and 100.0µs together, or 50.00ms at any percent."
	assert.Equal(t, []string{want}, got.failures)
	assert.Contains(t, got.report, "The check fails:\n\n- "+want+"\n")
	assert.Len(t, strings.Split(r.do("worktree", "list"), "\n"), 1)
}

func TestCompareWithoutTimeIsNotOK(t *testing.T) {
	r := driftRepo(t)
	r.commit("start")
	r.write("list/list.go", "package list\n\nfunc New() {}\n")
	ctx, cancel := context.WithTimeout(t.Context(), time.Nanosecond)
	defer cancel()
	got := compared(ctx, t, r, options{cache: t.TempDir(), rounds: 10, progress: io.Discard})
	assert.Contains(t, got.report, "CAN'T TELL")
	assert.Empty(t, got.failures)
}

func TestCompareNamesTheFailureOfABenchmark(t *testing.T) {
	r := newTestRepo(t)
	r.write("sum/sum.go", sumCode)
	r.write("sum/sum_test.go", strings.Replace(sumTest, "Add(n)\n", "if Add(n) > 10 {\n\t\t\tb.Fatal(\"too many\")\n\t\t}\n", 1))
	r.write(configPath, driftLimits)
	r.commit("start")
	r.do("switch", "-q", "-c", "change")
	r.write("sum/sum.go", strings.Replace(sumCode, "n + Step", "n + Step + 1", 1))

	o := options{cache: t.TempDir(), rounds: 6, benchtime: time.Microsecond, limit: time.Hour, progress: io.Discard}
	got := compared(t.Context(), t, r, o)
	assert.Contains(t, got.report, "| CAN'T TELL | sum.BenchmarkAdd | sec/op |  |  |  | it fails on the branch: sum_test.go:9: too many |")
	assert.Equal(t, []string{"sum.BenchmarkAdd fails in 6 of 6 runs on the branch and in 0 at the merge base; it fails on the branch: sum_test.go:9: too many"}, got.failures)
}

func TestCompareDoesNotFailOnABenchmarkThatFailsOnBothSides(t *testing.T) {
	r := newTestRepo(t)
	r.write("sum/sum.go", sumCode)
	r.write("sum/sum_test.go", strings.Replace(sumTest, "Add(n)\n", "if Add(n) > 9 {\n\t\t\tb.Fatal(\"too many\")\n\t\t}\n", 1))
	r.write(configPath, driftLimits)
	r.commit("start")
	r.do("switch", "-q", "-c", "change")
	r.write("sum/sum.go", strings.Replace(sumCode, "n + Step", "n + Step + 1", 1))

	o := options{cache: t.TempDir(), rounds: 6, benchtime: time.Microsecond, limit: time.Hour, progress: io.Discard}
	got := compared(t.Context(), t, r, o)
	assert.Contains(t, got.report, "| CAN'T TELL | sum.BenchmarkAdd |")
	assert.Empty(t, got.failures)
	assert.NotContains(t, got.report, "The check fails")
}

func compared(ctx context.Context, t *testing.T, r testRepo, o options) comparison {
	t.Helper()
	var got comparison
	require.NoError(t, withBuilder(ctx, r.repo, o, func(b *builder) (err error) {
		got, err = compare(ctx, b, "main")
		return err
	}))
	return got
}

func TestCompareGivesUpOnABenchmarkThatHangs(t *testing.T) {
	r := newTestRepo(t)
	r.write("sum/sum.go", sumCode)
	r.write("sum/sum_test.go", strings.Replace(strings.Replace(sumTest, "import \"testing\"", "import (\n\t\"testing\"\n\t\"time\"\n)", 1), "Add(n)\n", "for Add(n) > 9 {\n\t\t\ttime.Sleep(time.Hour)\n\t\t}\n", 1))
	r.write(configPath, driftLimits)
	r.commit("start")
	r.do("switch", "-q", "-c", "change")
	r.write("sum/sum.go", strings.Replace(sumCode, "n + Step", "n + Step + 1", 1))
	got := compared(t.Context(), t, r, options{cache: t.TempDir(), rounds: 10, benchtime: time.Microsecond, limit: 20 * time.Second, progress: io.Discard})
	assert.Contains(t, got.report, "| CAN'T TELL | sum.BenchmarkAdd |")
	assert.Contains(t, got.report, "one run takes more than 1s")
	assert.Empty(t, got.failures)
}

func TestTimeoutOnlyOnTheBranchHasNoVerdictAndDoesNotFail(t *testing.T) {
	timeout := errors.New("one run takes more than 1m0s, so 10 runs of each side do not fit in 20m0s")
	m := meter{config: tableLimits(), want: 10, progress: io.Discard, run: func(_ context.Context, s side, _ bench, _ string) (samples, error) {
		if s == head {
			return samples{}, timeout
		}
		return readSamples([]byte("BenchmarkSlow 1 5 ns/op\n"), 1)
	}}
	results := m.measure(t.Context(), []bench{{"a", "BenchmarkSlow"}})
	assert.Empty(t, tableLimits().failures(tableLimits().judgeAll(results), results))
	rows := tableLimits().judge(results[0])
	require.Len(t, rows, 1)
	assert.Equal(t, cantTell, rows[0].label)
	assert.Equal(t, "it fails on the branch: "+timeout.Error(), rows[0].reason)
}

func TestCompareNamesTheBenchmarksWithMoreRuns(t *testing.T) {
	r := driftRepo(t)
	r.commit("start")
	r.write("list/list.go", "package list\n\nconst Size = 1\n")
	o := options{cache: t.TempDir(), rounds: 10, benchtime: time.Microsecond, limit: time.Hour, progress: io.Discard, runs: map[bench]int{{"list", "BenchmarkList"}: 12}}
	got := compared(t.Context(), t, r, o)
	assert.Contains(t, got.report, "at least 10 runs of 1µs on each side, 12 for list.BenchmarkList, in turns")
}

func TestCompareRefusesMoreRunsForABenchmarkThatIsGone(t *testing.T) {
	r := driftRepo(t)
	r.commit("start")
	r.write("list/list.go", "package list\n\nfunc New() {}\n")
	o := options{cache: t.TempDir(), rounds: 10, progress: io.Discard, limit: time.Hour, runs: map[bench]int{{"list", "BenchmarkGone"}: 20}}
	err := withBuilder(t.Context(), r.repo, o, func(b *builder) error {
		_, err := compare(t.Context(), b, "main")
		return err
	})
	require.ErrorContains(t, err, "-runs: list.BenchmarkGone is not a benchmark")
}

func TestPartsOfACompareMeasureEachBenchmarkOnce(t *testing.T) {
	r := newTestRepo(t)
	r.write("sum/sum.go", sumCode)
	header, body, found := strings.Cut(sumTest, "func BenchmarkAdd")
	require.True(t, found)
	r.write("sum/sum_test.go", header+"func BenchmarkAdd"+body+"\nfunc BenchmarkMore"+body)
	r.write(configPath, driftLimits)
	r.commit("start")
	r.do("switch", "-q", "-c", "change")
	r.write("sum/sum.go", strings.Replace(sumCode, "n + Step", "n + Step + 1", 1))
	r.write("sum/lone.go", "package sum\n\nfunc Lone() int { return 1 }\n")

	more := []bench{{"sum", "BenchmarkMore"}}
	o := options{cache: t.TempDir(), rounds: 6, benchtime: time.Microsecond, limit: time.Hour, progress: io.Discard}
	only, rest := o, o
	only.only, rest.skip = more, more
	named := compared(t.Context(), t, r, only)
	others := compared(t.Context(), t, r, rest)
	assert.Contains(t, named.report, "| sum.BenchmarkMore |")
	assert.NotContains(t, named.report, "| sum.BenchmarkAdd |")
	assert.NotContains(t, named.report, "no benchmark covers")
	assert.Contains(t, others.report, "| sum.BenchmarkAdd |")
	assert.NotContains(t, others.report, "| sum.BenchmarkMore |")
	assert.Contains(t, others.report, "Changed code that no benchmark covers:\n\n- sum/lone.go: Lone (3)\n")
}
