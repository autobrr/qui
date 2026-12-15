// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestGetAllSearchHistoryForInstance(t *testing.T) {
	forceNonUTCLocal(t)
	assertBulkSearchHistoryForInstance(t, testdb.NewMigratedSQLite(t, "crossseed-bulk-search-history"))
}

func TestGetAllSearchHistoryForInstancePostgresIntegration(t *testing.T) {
	assertBulkSearchHistoryForInstance(t, testdb.NewMigratedPostgres(t, "crossseed-bulk-search-history"))
}

func assertBulkSearchHistoryForInstance(t *testing.T, db *database.DB) {
	t.Helper()
	ctx := t.Context()
	key := make([]byte, 32)
	store, err := models.NewCrossSeedStore(db, key)
	require.NoError(t, err)
	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	inst1, err := instanceStore.Create(ctx, "Inst1", "http://localhost:8081", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	inst2, err := instanceStore.Create(ctx, "Inst2", "http://localhost:8082", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	indexerStore, err := models.NewTorznabIndexerStore(db, key)
	require.NoError(t, err)
	idx1, err := indexerStore.Create(ctx, "Idx1", "http://idx/1", "key", nil, nil, true, 0, 30)
	require.NoError(t, err)
	idx2, err := indexerStore.Create(ctx, "Idx2", "http://idx/2", "key", nil, nil, true, 0, 30)
	require.NoError(t, err)

	t1 := time.Now().UTC().Add(-2 * time.Hour).Truncate(time.Second)
	t2 := time.Now().UTC().Add(-time.Hour).Truncate(time.Second)
	t3 := time.Now().UTC().Truncate(time.Second)

	hA := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	hB := "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	hC := "cccccccccccccccccccccccccccccccccccccccc"

	require.NoError(t, store.UpsertSearchHistory(ctx, inst1.ID, hA, t1))
	require.NoError(t, store.UpsertSearchHistory(ctx, inst1.ID, hB, t2))
	require.NoError(t, store.UpsertSearchHistory(ctx, inst2.ID, hC, t3))

	require.NoError(t, store.UpsertIndexerSearchHistory(ctx, inst1.ID, hA, []int{idx1.ID}, t1))
	require.NoError(t, store.UpsertIndexerSearchHistory(ctx, inst1.ID, hA, []int{idx2.ID}, t2))
	require.NoError(t, store.UpsertIndexerSearchHistory(ctx, inst1.ID, hB, []int{idx1.ID}, t3))
	require.NoError(t, store.UpsertIndexerSearchHistory(ctx, inst2.ID, hC, []int{idx1.ID}, t3))

	searchHistory, err := store.GetAllSearchHistoryForInstance(ctx, inst1.ID)
	require.NoError(t, err)
	require.Len(t, searchHistory, 2)
	require.WithinDuration(t, t1, searchHistory[hA], time.Second)
	require.WithinDuration(t, t2, searchHistory[hB], time.Second)
	require.NotContains(t, searchHistory, hC)

	indexerHistory, err := store.GetAllIndexerSearchHistoryForInstance(ctx, inst1.ID)
	require.NoError(t, err)
	require.Len(t, indexerHistory, 2)
	require.WithinDuration(t, t1, indexerHistory[hA][idx1.ID], time.Second)
	require.WithinDuration(t, t2, indexerHistory[hA][idx2.ID], time.Second)
	require.WithinDuration(t, t3, indexerHistory[hB][idx1.ID], time.Second)
	require.NotContains(t, indexerHistory, hC)
}
