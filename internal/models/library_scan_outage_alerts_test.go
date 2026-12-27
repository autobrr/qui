// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestCrossSeedStore_LibraryScanOutageAlerts(t *testing.T) {
	checkLibraryScanOutageAlerts(t, testdb.NewMigratedSQLite(t, "library-scan-outage-alerts"))
}

func TestCrossSeedStore_LibraryScanOutageAlertsPostgresIntegration(t *testing.T) {
	checkLibraryScanOutageAlerts(t, testdb.NewMigratedPostgres(t, "library-scan-outage-alerts"))
}

func checkLibraryScanOutageAlerts(t *testing.T, db *database.DB) {
	t.Helper()
	ctx := t.Context()
	store, err := models.NewCrossSeedStore(db, make([]byte, 32))
	require.NoError(t, err)
	alerts := func() map[int]models.LibraryScanOutageAlert {
		t.Helper()
		read, err := store.LibraryScanOutageAlerts(ctx)
		require.NoError(t, err)
		return read
	}
	require.Empty(t, alerts())

	want := map[int]models.LibraryScanOutageAlert{1: {UnavailableInstanceID: 3, ScheduleBlocked: true}, 2: {UnavailableInstanceID: 2}}
	require.NoError(t, store.SaveLibraryScanOutageAlerts(ctx, want))
	require.Equal(t, want, alerts())

	settings, err := store.GetSearchSettings(ctx)
	require.NoError(t, err)
	require.Equal(t, 24, settings.ScheduleIntervalHours, "the alerts need no saved Library settings")
	settings.CooldownMinutes = 900
	_, err = store.UpsertSearchSettings(ctx, settings)
	require.NoError(t, err)
	require.Equal(t, want, alerts(), "a save of the Library settings keeps them")

	require.NoError(t, store.SaveLibraryScanOutageAlerts(ctx, map[int]models.LibraryScanOutageAlert{}))
	require.Empty(t, alerts())
}
