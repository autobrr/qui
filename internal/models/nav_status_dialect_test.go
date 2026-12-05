// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models_test

import (
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
)

func createBackupRuns(t *testing.T, store *models.BackupStore, instanceID int, statuses ...models.BackupRunStatus) {
	t.Helper()
	start := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	for i, status := range statuses {
		require.NoError(t, store.CreateRun(t.Context(), &models.BackupRun{
			InstanceID:  instanceID,
			Kind:        models.BackupRunKindDaily,
			Status:      status,
			RequestedBy: "scheduler",
			RequestedAt: start.Add(time.Duration(i) * time.Hour),
		}))
	}
}

func checkInstancesWithAFailedBackup(t *testing.T, db *database.DB) {
	store := models.NewBackupStore(db)
	failed, err := store.CountInstancesWithFailedBackup(t.Context())
	require.NoError(t, err)
	require.Zero(t, failed)

	createBackupRuns(t, store, createDialectTestInstance(t, db, "Failed last"), models.BackupRunStatusSuccess, models.BackupRunStatusFailed, models.BackupRunStatusFailed)
	createBackupRuns(t, store, createDialectTestInstance(t, db, "Recovered"), models.BackupRunStatusFailed, models.BackupRunStatusSuccess)
	createBackupRuns(t, store, createDialectTestInstance(t, db, "Retrying"), models.BackupRunStatusFailed, models.BackupRunStatusCanceled, models.BackupRunStatusRunning, models.BackupRunStatusPending)
	createBackupRuns(t, store, createDialectTestInstance(t, db, "Healthy"), models.BackupRunStatusSuccess)

	failed, err = store.CountInstancesWithFailedBackup(t.Context())
	require.NoError(t, err)
	require.Equal(t, 2, failed)
}

func checkFailedActivitySince(t *testing.T, db *database.DB) {
	ctx := t.Context()
	instanceID := createDialectTestInstance(t, db, "Seedbox")
	otherID := createDialectTestInstance(t, db, "Archive")
	store := models.NewAutomationActivityStore(db)
	since := time.Now().UTC().Add(-24 * time.Hour)

	failed, err := store.CountFailedSince(ctx, since)
	require.NoError(t, err)
	require.Zero(t, failed)

	activities := []*models.AutomationActivity{
		{InstanceID: instanceID, Hash: strings.Repeat("a", 40), Action: models.ActivityActionDeleteFailed, Outcome: models.ActivityOutcomeFailed},
		{InstanceID: otherID, Hash: strings.Repeat("b", 40), Action: models.ActivityActionLimitFailed, Outcome: models.ActivityOutcomeFailed},
		{InstanceID: instanceID, Hash: strings.Repeat("c", 40), Action: models.ActivityActionDeletedRatio, Outcome: models.ActivityOutcomeSuccess},
		{InstanceID: instanceID, Hash: strings.Repeat("d", 40), Action: models.ActivityActionRuleSkipped, Outcome: models.ActivityOutcomeSkipped},
		{InstanceID: instanceID, Hash: strings.Repeat("e", 40), Action: models.ActivityActionDeleteFailed, Outcome: models.ActivityOutcomeFailed},
	}
	for _, activity := range activities {
		require.NoError(t, store.Create(ctx, activity, nil))
	}
	_, err = db.ExecContext(ctx, `UPDATE automation_activity SET created_at = ? WHERE id = ?`, since.Add(-time.Minute), activities[4].ID)
	require.NoError(t, err)

	failed, err = store.CountFailedSince(ctx, since)
	require.NoError(t, err)
	require.Equal(t, 2, failed)
}
