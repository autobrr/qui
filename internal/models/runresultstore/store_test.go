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
	batch := []runresultstore.Row{
		{Seq: 1, Class: "skipped", Reason: "no_match", ReleaseTitle: "Lantern.Coast.S02E04", CreatedAt: now},
		{Seq: 2, Class: "added", Reason: "added", ReleaseTitle: "Amber.Lantern.S01E05", CreatedAt: now},
		{Seq: 3, Class: "skipped", Reason: "no_match", CreatedAt: now},
	}
	require.NoError(t, store.Append(ctx, runresultstore.KindRSS, 7, batch[:2]))
	require.NoError(t, store.Append(ctx, runresultstore.KindRSS, 7, batch),
		"a batch whose commit reached the database before an error is sent again with the next one")

	total, err := store.Count(ctx, runresultstore.KindRSS, 7, runresultstore.Filter{})
	require.NoError(t, err)
	require.Equal(t, 3, total)
	counts, err := store.Counts(ctx, runresultstore.KindRSS, []int64{7})
	require.NoError(t, err)
	require.ElementsMatch(t, []runresultstore.ReasonCount{
		{Reason: "added", Class: "added", Count: 1},
		{Reason: "no_match", Class: "skipped", Count: 2},
	}, counts[7].Reasons, "a result counts once")

	batch[1].Recheck = "checking"
	require.NoError(t, store.Append(ctx, runresultstore.KindLibrary, 7, batch))
	require.NoError(t, store.FinishRecheck(ctx, runresultstore.KindLibrary, 7, 2, runresultstore.RecheckResult{Recheck: "seeding"}))
	require.NoError(t, store.Append(ctx, runresultstore.KindLibrary, 7, batch))
	counts, err = store.Counts(ctx, runresultstore.KindLibrary, []int64{7})
	require.NoError(t, err)
	require.Equal(t, map[string]int{"seeding": 1}, counts[7].Rechecks, "a retry keeps the completed recheck")
}

func TestAppendSavesAFullChunkAndReadsItBack(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	store := runresultstore.New(testdb.NewMigratedSQLite(t, "run-results-chunk"))
	now := time.Now()

	rows := make([]runresultstore.Row, 0, 200)
	for seq := range int64(200) {
		rows = append(rows, runresultstore.Row{Seq: seq + 1, Class: "skipped", Reason: "no_match", CreatedAt: now})
	}
	rows[0] = runresultstore.Row{Seq: 1, Class: "added", Reason: "added", InstanceID: 7, InstanceName: "main", CreatedAt: now}
	require.NoError(t, store.Append(ctx, runresultstore.KindRSS, 3, rows), "a batch of exactly one chunk saves")

	total, err := store.Count(ctx, runresultstore.KindRSS, 3, runresultstore.Filter{})
	require.NoError(t, err)
	require.Equal(t, 200, total)
	after, err := store.Count(ctx, runresultstore.KindRSS, 3, runresultstore.Filter{AfterSeq: 150})
	require.NoError(t, err)
	require.Equal(t, 50, after, "only the results after the sequence number count")

	page, err := store.Page(ctx, runresultstore.KindRSS, 3, runresultstore.Filter{Class: "added"}, 10, 0)
	require.NoError(t, err)
	require.Len(t, page, 1)
	require.Equal(t, 7, page[0].InstanceID, "an instance is saved")
	require.Zero(t, page[0].CrossSeedInstanceID, "no instance reads back as none")
}
