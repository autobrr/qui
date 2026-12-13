// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package runhistory_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/runhistory"
)

func TestASearchCountsOnlyTheResultsThatMatch(t *testing.T) {
	t.Parallel()
	rig := newSQLiteRig(t)
	run := rig.rssRun(time.Now())
	rig.record(runhistory.RSS, run,
		result(runresult.Added, "Lantern.Coast.S01E01"),
		result(runresult.NoMatch, "Lantern.Coast.S01E02"),
		result(runresult.NoMatch, "Other.Show.S01E01"),
		result(runresult.SkippedRecheck, "Lantern.Coast.S01E03"),
		result(runresult.DownloadFailed, "Other.Show.S01E02"),
	)

	page := rig.page(run, runhistory.Query{Search: "lantern"})
	require.Equal(t, runhistory.ClassCounts{Added: 1, Skipped: 2}, page.ClassCounts)
	require.Equal(t, runhistory.ReasonCounts{"added": {"added": 1}, "skipped": {"no_match": 1, "skipped_recheck": 1}}, page.ReasonCounts)

	skipped := rig.page(run, runhistory.Query{Search: "lantern", Class: runresult.ClassSkipped, Reason: "no_match"})
	require.Equal(t, []string{"Lantern.Coast.S01E02"}, titles(skipped))
	require.Equal(t, page.ClassCounts, skipped.ClassCounts, "a class or a reason does not narrow the counts of a search")
	require.Equal(t, page.ReasonCounts, skipped.ReasonCounts)
}

func TestRunCountsHoldTheCountsOfEachClassAndReason(t *testing.T) {
	t.Parallel()
	rig := newSQLiteRig(t)
	dry := rig.rssRun(time.Now())
	other := rig.rssRun(time.Now())
	rig.record(runhistory.RSS, dry,
		result(runresult.WouldAdd, "would-add-1"),
		result(runresult.WouldAdd, "would-add-2"),
		result(runresult.NoMatch, "no-match"),
		result(runresult.AlignmentFailed, "stranded"),
	)

	counts, err := rig.history.RunCounts(rig.ctx, runhistory.RSS, []int64{dry, other})
	require.NoError(t, err)
	require.Equal(t, runhistory.ClassCounts{Skipped: 3, Stranded: 1}, counts[dry].Counts)
	require.Equal(t, runhistory.ReasonCounts{"skipped": {"would_add": 2, "no_match": 1}, "stranded": {"alignment_failed": 1}}, counts[dry].ReasonCounts)
	require.Equal(t, runhistory.RunCounts{ReasonCounts: runhistory.ReasonCounts{}}, counts[other], "a run with no results has zero counts")
}

func TestASearchOnARunWhoseSkippedResultsWereRemovedCountsNoMatch(t *testing.T) {
	t.Parallel()
	rig := newSQLiteRig(t)
	now := time.Now()
	run := rig.rssRun(now.Add(-11 * time.Hour))
	rig.record(runhistory.RSS, run, result(runresult.NoMatch, "Lantern.Coast.S01E01"), result(runresult.NoMatch, "Other.Show.S01E01"))
	for i := range 10 {
		newer := rig.rssRun(now.Add(-time.Duration(10-i) * time.Hour))
		rig.record(runhistory.RSS, newer, result(runresult.NoMatch, "newer"))
	}
	require.False(t, rig.page(run, runhistory.Query{}).SkippedKept, "the run is outside the 10 newest")

	page := rig.page(run, runhistory.Query{Search: "lantern"})
	require.Empty(t, page.Results)
	require.Equal(t, runhistory.ClassCounts{}, page.ClassCounts, "a search counts only the results that are still kept")
	require.Equal(t, runhistory.ReasonCounts{}, page.ReasonCounts)
}
