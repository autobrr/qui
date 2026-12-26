// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models_test

import (
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestCrossSeedPartialPoolSavedReasonRules(t *testing.T) {
	checkPartialPoolSavedReasonRules(t, testdb.NewMigratedSQLite(t, "partial-pool-saved-reasons"))
}

func TestCrossSeedPartialPoolSavedReasonRulesPostgresIntegration(t *testing.T) {
	checkPartialPoolSavedReasonRules(t, testdb.NewMigratedPostgres(t, "partial-pool-saved-reasons"))
}

func checkPartialPoolSavedReasonRules(t *testing.T, db *database.DB) {
	t.Helper()
	const (
		pending   = "partial pool recheck pending"
		requested = "partial pool recheck requested"
	)
	texts := []string{
		pending, requested, "partial pool recheck observed", "", "synthetic message from an older version",
		"Partial pool recheck pending", "partial pool recheck pending ",
		"Partial pool recheck requested", "partial pool recheck requested ",
	}
	store, _, firstID, secondID := newPartialPoolTestStoreWithDB(t, db)
	ctx := t.Context()
	for i, test := range []struct {
		status, file string
		lookedUp     []string
		claimable    []string
	}{
		{status: "verifying", file: "missing", lookedUp: []string{requested}, claimable: []string{pending}},
		{status: "verifying", file: "propagating", lookedUp: []string{requested}},
		{status: "verifying", file: "verifying", lookedUp: []string{requested}},
		{status: "rechecking", file: "missing", lookedUp: []string{requested}},
		{status: "rechecking", file: "verifying", lookedUp: []string{requested}},
		{status: "acquiring", file: "missing"},
		{status: "waiting", file: "missing", claimable: texts},
		{status: "blocked", file: "missing", claimable: texts},
		{status: "complete", file: "missing", claimable: texts},
		{status: "manual", file: "missing", claimable: texts},
		{status: "removed", file: "missing", claimable: texts},
	} {
		for j, text := range texts {
			t.Run(fmt.Sprintf("%s member with %s file and %q", test.status, test.file, text), func(t *testing.T) {
				row := 3 * (i*len(texts) + j)
				memberHash, candidateHash, sourceHash := fmt.Sprintf("%040x", row+1), fmt.Sprintf("%040x", row+2), fmt.Sprintf("%040x", row+3)
				_, member, err := store.RegisterPartialPoolMember(ctx, partialPoolRegistration(t, firstID, firstID, memberHash, "", "", sourceHash))
				require.NoError(t, err)
				_, candidate, err := store.RegisterPartialPoolMember(ctx, partialPoolRegistration(t, secondID, firstID, candidateHash, "", "", sourceHash))
				require.NoError(t, err)
				require.Equal(t, member.PoolID, candidate.PoolID)
				_, err = db.ExecContext(ctx, "UPDATE cross_seed_partial_pool_member_files SET status = ? WHERE id = ?", test.file, member.Files[1].ID)
				require.NoError(t, err)
				_, err = db.ExecContext(ctx, "UPDATE cross_seed_partial_pool_members SET status = ?, last_error = ? WHERE id = ?", test.status, text, member.ID)
				require.NoError(t, err)
				_, err = db.ExecContext(ctx, "UPDATE cross_seed_partial_pool_members SET status = 'waiting' WHERE id = ?", candidate.ID)
				require.NoError(t, err)

				awaiting, err := store.ListPartialPoolMembersAwaitingRecheckObservation(ctx)
				require.NoError(t, err)
				require.Equal(t, slices.Contains(test.lookedUp, text), slices.ContainsFunc(awaiting, func(found *models.CrossSeedPartialPoolMember) bool {
					return found.ID == member.ID
				}))

				pool, err := store.GetPartialPool(ctx, member.PoolID)
				require.NoError(t, err)
				at := slices.IndexFunc(pool.Members, func(loaded *models.CrossSeedPartialPoolMember) bool { return loaded.ID == member.ID })
				loaded := &models.CrossSeedPartialPoolMember{Status: test.status, Reason: models.PartialPoolReasonFromText(text), Files: member.Files}
				if test.status == "removed" {
					require.Negative(t, at)
				} else {
					loaded = pool.Members[at]
				}
				require.Equal(t, slices.Contains(test.lookedUp, text), loaded.AwaitsRecheckStart())
				require.Equal(t, test.status == "verifying" && slices.Contains(test.claimable, text), loaded.LeavesDownloadSlotFree())

				now := candidate.CreatedAt.Add(time.Hour)
				claimed, err := store.ClaimPartialPoolDownloader(ctx, candidate.ID, 0, candidate.CreatedAt, now, now.Add(-time.Minute))
				require.NoError(t, err)
				require.Equal(t, slices.Contains(test.claimable, text), claimed)
			})
		}
	}
}
