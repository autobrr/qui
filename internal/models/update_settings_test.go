// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/pkg/version"
)

func TestNightlyChannelSurvivesAStableUpdate(t *testing.T) {
	testNightlyChannelSurvivesAStableUpdate(t, testdb.NewMigratedSQLite(t, "nightly-channel"))
}

func TestNightlyChannelSurvivesAStableUpdatePostgresIntegration(t *testing.T) {
	testNightlyChannelSurvivesAStableUpdate(t, testdb.NewMigratedPostgres(t, "nightly-channel"))
}

func testNightlyChannelSurvivesAStableUpdate(t *testing.T, db *database.DB) {
	t.Helper()
	ctx := t.Context()
	start := func(running string, want version.Channel) {
		t.Helper()
		channel, err := models.NewUpdateSettingsStore(db).ChannelOnStart(ctx, running)
		require.NoError(t, err)
		require.Equal(t, want, channel, running)
	}

	start("v1.37.2", version.ChannelStable)
	start("v1.38.0-nightly.20261201", version.ChannelNightly)
	start("v1.38.0", version.ChannelNightly)

	require.NoError(t, models.NewUpdateSettingsStore(db).SetChannel(ctx, version.ChannelStable))
	start("v1.39.0-nightly.20261213", version.ChannelStable)
}

func TestNightlyStillChecksForNightliesWhenSavingFails(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "nightly-save-failed")
	ctx := t.Context()
	_, err := db.ExecContext(ctx, `
		CREATE TRIGGER refuse_channel BEFORE INSERT ON update_settings
		BEGIN SELECT RAISE(ABORT, 'save refused'); END`)
	require.NoError(t, err)

	channel, err := models.NewUpdateSettingsStore(db).ChannelOnStart(ctx, "v1.38.0-nightly.20261201")
	require.ErrorContains(t, err, "save refused")
	require.Equal(t, version.ChannelNightly, channel)
}

func TestUpdateSettingsStoreKeepsTheChosenChannel(t *testing.T) {
	store := models.NewUpdateSettingsStore(testdb.NewMigratedSQLite(t, "update-settings"))
	ctx := t.Context()

	channel, err := store.Channel(ctx)
	require.NoError(t, err)
	require.Empty(t, channel)

	require.NoError(t, store.SetChannel(ctx, version.ChannelNightly))
	require.NoError(t, store.SetChannel(ctx, version.ChannelStable))

	channel, err = store.Channel(ctx)
	require.NoError(t, err)
	require.Equal(t, version.ChannelStable, channel)
}
