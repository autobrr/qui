// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
)

type comparison struct {
	report   string
	failures []string
}

func compare(ctx context.Context, b *builder, baseRef string) (comparison, error) {
	setup := context.WithoutCancel(ctx)
	baseCommit, err := b.repo.gitLine(setup, "merge-base", baseRef, "HEAD")
	if err != nil {
		return comparison{}, err
	}
	headCommit, edited, err := b.repo.freeze(setup, b.scratch)
	if err != nil {
		return comparison{}, err
	}
	release, err := lockMeasuring(ctx, b.cache, b.progress)
	if err != nil {
		return comparison{}, err
	}
	defer release()
	ctx, cancel := context.WithTimeout(ctx, b.limit)
	defer cancel()
	picked, err := selectBenchmarks(ctx, b, baseCommit, headCommit)
	if errors.Is(ctx.Err(), context.DeadlineExceeded) && !picked.stopped {
		return comparison{report: fmt.Sprintf("%s: the time limit of %s ended before the command knew which benchmarks the change touches.\n", cantTell, b.limit)}, nil
	}
	if err != nil {
		return comparison{}, err
	}
	for one := range b.runs {
		if !slices.Contains(picked.now.benches, one) {
			return comparison{}, fmt.Errorf("-runs: %s is not a benchmark", one)
		}
	}
	for _, one := range slices.Concat(b.only, b.skip) {
		if !slices.Contains(picked.now.benches, one) {
			return comparison{}, fmt.Errorf("-only or -skip: %s is not a benchmark", one)
		}
	}
	picked.touched = slices.DeleteFunc(picked.touched, func(one bench) bool { return !b.measures(one) })
	if picked.noCode {
		return comparison{report: fmt.Sprintf("No Go code changed since %s, so there is nothing to compare.\n", short(baseCommit))}, nil
	}
	m := meter{config: picked.now.config, want: b.rounds, roundsFor: b.runs, progress: b.progress, run: func(ctx context.Context, s side, one bench, pattern string) (samples, error) {
		at := baseCommit
		if s == head {
			at = headCommit
		}
		return b.measure(ctx, at, one, pattern)
	}}
	results := m.measure(ctx, picked.touched)
	for _, one := range picked.now.benches {
		if why := picked.changed[one]; why != "" && b.measures(one) {
			results = append(results, &result{bench: one, problem: why})
		}
	}
	branch := short(headCommit)
	if edited {
		if branch, err = b.repo.gitLine(setup, "rev-parse", "--short=9", "HEAD"); err != nil {
			return comparison{}, err
		}
		branch += " with uncommitted changes"
	}
	return picked.report(branch, short(baseCommit), results, b.options), nil
}

func (s selection) report(branch, start string, results []*result, o options) comparison {
	var b strings.Builder
	rows := s.now.config.judgeAll(results)
	failures := s.now.config.failures(rows, results)
	if len(rows) == 0 {
		b.WriteString("No benchmark runs the changed code.\n")
	} else {
		fmt.Fprintf(&b, "%s. The branch at %s against its merge base %s, at least %d runs of %s on each side%s, in turns on one machine (%s).\n\n", tally(rows), branch, start, o.rounds, o.benchtime, moreRuns(results, o), machine(results))
		b.WriteString(table(rows))
	}
	if len(o.only) > 0 {
		b.WriteString("\nThis part measures only these benchmarks:\n\n" + bullets(names(o.only)))
	}
	if len(o.skip) > 0 {
		b.WriteString("\nThis part leaves out these benchmarks:\n\n" + bullets(names(o.skip)))
	}
	if s.otherGo {
		b.WriteString("\nThe version of Go changed, so every benchmark counts as touched.\n")
	}
	if s.stopped {
		fmt.Fprintf(&b, "\nThe time limit of %s ended before the command knew which changed code has no benchmark.\n", o.limit)
	}
	if len(s.uncovered) > 0 {
		b.WriteString("\nChanged code that no benchmark covers:\n\n" + bullets(s.uncovered))
	}
	if len(failures) > 0 {
		b.WriteString("\nThe check fails:\n\n" + bullets(failures))
	}
	return comparison{report: b.String(), failures: failures}
}

func (c config) failures(rows []row, results []*result) []string {
	var found []string
	for _, r := range rows {
		if r.label == look {
			l := c.limitFor(r.bench, r.name, r.unit)
			found = append(found, fmt.Sprintf("%s.%s %s: %s at the merge base, %s on the branch, %s. Its limit is %g%% and %s together, or %s at any percent.",
				r.bench.dir, r.name, r.unit, amount(r.before, r.unit), amount(r.after, r.unit), r.loss(), l.Percent, amount(l.Min, r.unit), amount(l.Any, r.unit)))
		}
	}
	for _, r := range results {
		if r.failsOnlyNow() {
			found = append(found, fmt.Sprintf("%s fails in %d of %d runs on the branch and in %d at the merge base; %s", r.bench, r.failed[head], r.rounds, r.failed[base], r.failure))
		}
	}
	return found
}

func names(benches []bench) []string {
	out := make([]string, 0, len(benches))
	for _, one := range benches {
		out = append(out, one.String())
	}
	return out
}

func moreRuns(results []*result, o options) string {
	var more strings.Builder
	for _, r := range results {
		if r.want > o.rounds {
			fmt.Fprintf(&more, ", %d for %s", r.want, r.bench)
		}
	}
	return more.String()
}
