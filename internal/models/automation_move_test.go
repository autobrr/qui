// Copyright (c) 2025-2026, s0up and the autobrr contributors.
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

func allowMove(*models.Automation) error { return nil }

func pendingDeletesOf(t *testing.T, db *database.DB, ruleID int) int {
	t.Helper()
	var count int
	require.NoError(t, db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM automation_pending_deletes WHERE rule_id = ?`, ruleID).Scan(&count))
	return count
}

func addPendingDelete(t *testing.T, db *database.DB, instanceID, ruleID int) {
	t.Helper()
	_, err := db.ExecContext(t.Context(), `INSERT INTO automation_pending_deletes (instance_id, rule_id, torrent_hash, unregistered_since) VALUES (?, ?, ?, ?)`,
		instanceID, ruleID, "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a", time.Now().UTC())
	require.NoError(t, err)
}

func checkMoveToGlobal(t *testing.T, db *database.DB) {
	ctx := t.Context()
	first := createDialectTestInstance(t, db, "First")
	second := createDialectTestInstance(t, db, "Second")
	store := models.NewAutomationStore(db)
	taken := createExternalProgramAutomation(t, store, first, "Taken", 7)
	_, err := store.MoveToGlobal(ctx, first, taken.ID, false, allowMove)
	require.NoError(t, err)
	rule := createExternalProgramAutomation(t, store, first, "TAKEN", 7)
	other := createExternalProgramAutomation(t, store, second, "taken", 7)
	createExternalProgramAutomation(t, store, first, "Taken", 7)
	addPendingDelete(t, db, first, rule.ID)

	moved, err := store.MoveToGlobal(ctx, first, rule.ID, true, allowMove)
	require.NoError(t, err)

	require.Equal(t, rule.ID, moved.Rule.ID)
	require.Equal(t, models.GlobalRuleOwner(), moved.Rule.Owner)
	require.Equal(t, "TAKEN (imported)", moved.Rule.Name)
	require.False(t, moved.Rule.Enabled)
	require.Equal(t, models.SelectOnly, moved.Rule.InstanceSelection.Mode)
	require.Len(t, moved.Rule.InstanceSelection.Instances, 1)
	require.Equal(t, "First", moved.Rule.InstanceSelection.Instances[0].Name)
	require.Equal(t, []*models.AutomationReference{{ID: other.ID, Owner: models.InstanceRuleOwner(second), Name: "taken"}}, moved.SameName)
	require.Zero(t, pendingDeletesOf(t, db, rule.ID), "the Pending deletes of the rule go, as when it is turned off")
	global, err := store.List(ctx, models.GlobalRuleOwner())
	require.NoError(t, err)
	require.Equal(t, []int{taken.ID, rule.ID}, []int{global[0].ID, global[1].ID}, "the moved rule is last in the Global order")
}

func TestMoveToGlobalLeavesTheRuleAsItWasWhenItFailsHalfway(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "move-to-global")
	ctx := t.Context()
	instance := createDialectTestInstance(t, db, "Seedbox")
	store := models.NewAutomationStore(db)
	rule := createExternalProgramAutomation(t, store, instance, "Rule", 7)
	addPendingDelete(t, db, instance, rule.ID)
	_, err := db.ExecContext(ctx, `CREATE TRIGGER refuse_pending_delete_removal BEFORE DELETE ON automation_pending_deletes BEGIN SELECT RAISE(ABORT, 'refused'); END`)
	require.NoError(t, err)

	_, err = store.MoveToGlobal(ctx, instance, rule.ID, true, allowMove)
	require.ErrorContains(t, err, "refused")

	after, err := store.Get(ctx, models.InstanceRuleOwner(instance), rule.ID)
	require.NoError(t, err)
	require.Equal(t, rule.Name, after.Name)
	require.True(t, after.Enabled)
	require.Equal(t, rule.SortOrder, after.SortOrder)
	require.Equal(t, 1, pendingDeletesOf(t, db, rule.ID))
}

func TestMoveToGlobalChecksTheSortingSettings(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "move-to-global-sorting")
	ctx := t.Context()
	instance := createDialectTestInstance(t, db, "Seedbox")
	store := models.NewAutomationStore(db)
	rule := createExternalProgramAutomation(t, store, instance, "Rule", 7)
	rule.SortingConfig = &models.SortingConfig{SchemaVersion: "1", Type: models.SortingTypeSimple, Direction: models.SortDirectionDESC, Field: models.FieldRatio}
	_, err := store.Update(ctx, rule)
	require.NoError(t, err)

	var checked *models.SortingConfig
	_, err = store.MoveToGlobal(ctx, instance, rule.ID, true, func(moving *models.Automation) error {
		checked = moving.SortingConfig
		return nil
	})
	require.NoError(t, err)
	require.Equal(t, rule.SortingConfig, checked)
}
