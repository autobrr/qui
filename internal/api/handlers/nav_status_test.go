// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestNavStatusCountsFailedBackupsAndAutomations(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "nav-status")
	ctx := t.Context()
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	instance, err := instances.Create(ctx, "Seedbox", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)

	backupStore := models.NewBackupStore(db)
	require.NoError(t, backupStore.CreateRun(ctx, &models.BackupRun{
		InstanceID:  instance.ID,
		Kind:        models.BackupRunKindDaily,
		Status:      models.BackupRunStatusFailed,
		RequestedBy: "scheduler",
		RequestedAt: time.Now().UTC(),
	}))
	activityStore := models.NewAutomationActivityStore(db)
	for _, hash := range []string{strings.Repeat("a", 40), strings.Repeat("b", 40)} {
		require.NoError(t, activityStore.Create(ctx, &models.AutomationActivity{
			InstanceID: instance.ID,
			Hash:       hash,
			Action:     models.ActivityActionDeleteFailed,
			Outcome:    models.ActivityOutcomeFailed,
		}, nil))
	}

	rec := httptest.NewRecorder()
	NewNavStatusHandler(backupStore, activityStore).Get(rec, httptest.NewRequest(http.MethodGet, "/api/nav-status", nil))

	require.Equal(t, http.StatusOK, rec.Code)
	require.JSONEq(t, `{"backups":{"failed":1},"automations":{"failed":2}}`, rec.Body.String())
}
