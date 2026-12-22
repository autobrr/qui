// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package workflows

import (
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"testing"

	"github.com/stretchr/testify/require"
)

var benchRuns = regexp.MustCompile(`-runs\s+(\S+)`)

func benchRunsIn(t *testing.T, parts ...string) []string {
	t.Helper()
	source, err := os.ReadFile(filepath.Join(parts...))
	require.NoError(t, err)
	matches := benchRuns.FindAllStringSubmatch(string(source), -1)
	runs := make([]string, 0, len(matches))
	for _, match := range matches {
		runs = append(runs, match[1])
	}
	slices.Sort(runs)
	return runs
}

func TestBenchCompareRunsMatchMakeBenchCompare(t *testing.T) {
	workflow := benchRunsIn(t, "..", "..", ".github", "workflows", "bench-compare.yml")
	makefile := benchRunsIn(t, "..", "..", "Makefile")
	require.NotEmpty(t, workflow, "bench-compare.yml lost its -runs flags")
	require.Equal(t, workflow, makefile,
		"the -runs flags of benchcompare differ between .github/workflows/bench-compare.yml and make bench-compare in the Makefile: give both the same benchmarks and counts")
}
