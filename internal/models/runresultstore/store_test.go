// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package runresultstore_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models/runresultstore"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestAppendingABatchAgainSavesItOnceSQLite(t *testing.T) {
	t.Parallel()
	checkAppendingABatchAgainSavesItOnce(t, testdb.NewMigratedSQLite(t, "run-results-append"))
}

func TestAppendingABatchAgainSavesItOncePostgresIntegration(t *testing.T) {
	t.Parallel()
	checkAppendingABatchAgainSavesItOnce(t, testdb.NewMigratedPostgres(t, "run_results_append"))
}

func checkAppendingABatchAgainSavesItOnce(t *testing.T, db *database.DB) {
	t.Helper()
	ctx := t.Context()
	store := runresultstore.New(db)
	now := time.Now()
	first := []runresultstore.Row{
		{Seq: 1, Class: "skipped", Reason: "no_match", ReleaseTitle: "Lantern.Coast.S02E04", CreatedAt: now},
		{Seq: 2, Class: "added", Reason: "added", ReleaseTitle: "Amber.Lantern.S01E05", CreatedAt: now},
	}
	require.NoError(t, store.Append(ctx, runresultstore.KindRSS, 7, first))
	require.NoError(t, store.Append(ctx, runresultstore.KindRSS, 7, append(first, runresultstore.Row{Seq: 3, Class: "skipped", Reason: "no_match", CreatedAt: now})),
		"a batch whose commit reached the database before an error is sent again with the next one")

	total, err := store.Count(ctx, runresultstore.KindRSS, 7, runresultstore.Filter{})
	require.NoError(t, err)
	require.Equal(t, 3, total)
	counts, err := store.Counts(ctx, runresultstore.KindRSS, []int64{7})
	require.NoError(t, err)
	require.ElementsMatch(t, []runresultstore.ReasonCount{
		{Reason: "added", Class: "added", Count: 1},
		{Reason: "no_match", Class: "skipped", Count: 2},
	}, counts[7], "a result counts once")
}
