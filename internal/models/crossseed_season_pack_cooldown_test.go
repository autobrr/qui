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

func TestSeasonPackCooldownStore(t *testing.T) {
	forceNonUTCLocal(t)
	runSeasonPackCooldownStore(t, testdb.NewMigratedSQLite(t, "season-pack-cooldowns"))
}

func TestSeasonPackCooldownStorePostgresIntegration(t *testing.T) {
	runSeasonPackCooldownStore(t, testdb.NewMigratedPostgres(t, "season-pack-cooldowns"))
}

func runSeasonPackCooldownStore(t *testing.T, db *database.DB) {
	t.Helper()
	ctx := t.Context()
	store, err := models.NewCrossSeedStore(db, make([]byte, 32))
	require.NoError(t, err)
	now := time.Now().UTC().Truncate(time.Second)
	expiredBefore := now.Add(-12 * time.Hour)
	record := func(cooldown models.SeasonPackCooldown) {
		t.Helper()
		require.NoError(t, store.RecordSeasonPackCooldown(ctx, cooldown, expiredBefore))
	}
	get := func(scope models.SeasonPackCooldownScope, key string) (models.SeasonPackCooldown, bool) {
		t.Helper()
		cooldown, found, err := store.GetSeasonPackCooldown(ctx, scope, key)
		require.NoError(t, err)
		return cooldown, found
	}

	record(models.SeasonPackCooldown{Scope: models.SeasonPackCooldownRelease, Key: "release", UsableEpisodes: 3, FailedAt: now.Add(-time.Hour)})
	record(models.SeasonPackCooldown{Scope: models.SeasonPackCooldownRelease, Key: "release", UsableEpisodes: 1, FailedAt: now})
	release, found := get(models.SeasonPackCooldownRelease, "release")
	require.True(t, found)
	require.Equal(t, 3, release.UsableEpisodes, "a release keeps its highest count of Usable episodes")
	require.True(t, release.FailedAt.Equal(now), "the latest failure restarts the wait: %s", release.FailedAt)

	_, found = get(models.SeasonPackCooldownTorrent, "release")
	require.False(t, found, "a release row does not answer for a torrent with the same key")

	record(models.SeasonPackCooldown{Scope: models.SeasonPackCooldownTorrent, Key: "for-good", HeldForGood: true, FailedAt: now.Add(-30 * 24 * time.Hour)})
	record(models.SeasonPackCooldown{Scope: models.SeasonPackCooldownTorrent, Key: "for-good", FailedAt: now.Add(-20 * 24 * time.Hour)})
	record(models.SeasonPackCooldown{Scope: models.SeasonPackCooldownTorrent, Key: "timed", FailedAt: expiredBefore.Add(-time.Minute)})
	record(models.SeasonPackCooldown{Scope: models.SeasonPackCooldownTorrent, Key: "fresh", FailedAt: now})

	forGood, found := get(models.SeasonPackCooldownTorrent, "for-good")
	require.True(t, found, "a write keeps rows held for good")
	require.True(t, forGood.HeldForGood, "a later timed failure does not end a hold for good")
	_, found = get(models.SeasonPackCooldownTorrent, "timed")
	require.False(t, found, "a write deletes timed rows older than 12 hours")
	_, found = get(models.SeasonPackCooldownRelease, "release")
	require.True(t, found)

	for _, key := range []string{"1:release", "2:release", "3:release"} {
		record(models.SeasonPackCooldown{Scope: models.SeasonPackCooldownSkipRecheck, Key: key, FailedAt: now})
	}
	require.NoError(t, store.DeleteSeasonPackCooldowns(ctx, models.SeasonPackCooldownSkipRecheck, []string{"1:release", "3:release", "release"}))
	var left []string
	for _, key := range []string{"1:release", "2:release", "3:release"} {
		if _, found := get(models.SeasonPackCooldownSkipRecheck, key); found {
			left = append(left, key)
		}
	}
	require.Equal(t, []string{"2:release"}, left)
	_, found = get(models.SeasonPackCooldownRelease, "release")
	require.True(t, found, "a delete leaves the rows of another scope")
}
