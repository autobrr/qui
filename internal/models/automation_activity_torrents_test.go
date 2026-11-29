// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models_test

import (
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
)

func activityTorrents(prefix string, n int) []models.ActivityTorrent {
	torrents := make([]models.ActivityTorrent, 0, n)
	for i := range n {
		torrents = append(torrents, models.ActivityTorrent{Hash: fmt.Sprintf("%s%038d", prefix, i), Name: fmt.Sprintf("Built.Name.S01E%03d-GRP", i)})
	}
	return torrents
}

func createActivityWithTorrents(t *testing.T, store *models.AutomationActivityStore, instanceID int, torrents []models.ActivityTorrent) *models.AutomationActivity {
	t.Helper()
	activity := &models.AutomationActivity{InstanceID: instanceID, Action: models.ActivityActionTagsChanged, Outcome: models.ActivityOutcomeSuccess, Details: []byte(`{}`)}
	require.NoError(t, store.Create(t.Context(), activity, torrents))
	require.Positive(t, activity.ID)
	return activity
}

func checkActivityTorrentsPageInOrder(t *testing.T, db *database.DB) {
	ctx := t.Context()
	instanceID := createDialectTestInstance(t, db, "Seedbox")
	otherID := createDialectTestInstance(t, db, "Other")
	store := models.NewAutomationActivityStore(db)

	torrents := activityTorrents("zz", 450)
	torrents[0] = models.ActivityTorrent{
		Hash:             torrents[0].Hash,
		Name:             torrents[0].Name,
		TrackerDomain:    "tracker.example.invalid",
		TagsAdded:        []string{"keep", "seeding"},
		TagsRemoved:      []string{"new"},
		Category:         "tv",
		MovePath:         "/data/tv",
		Size:             new(int64(4 << 30)),
		Ratio:            new(1.25),
		AddedOn:          new(int64(1_764_000_000)),
		UploadLimitKiB:   new(int64(512)),
		DownloadLimitKiB: new(int64(-1)),
		RatioLimit:       new(2.0),
		SeedingMinutes:   new(int64(1440)),
	}
	activity := createActivityWithTorrents(t, store, instanceID, torrents)

	first, err := store.ListTorrents(ctx, instanceID, activity.ID, 1, 0)
	require.NoError(t, err)
	require.Equal(t, models.ActivityTorrentPage{Total: 450, Items: torrents[:1]}, first)

	across, err := store.ListTorrents(ctx, instanceID, activity.ID, 20, 190)
	require.NoError(t, err)
	require.Equal(t, models.ActivityTorrentPage{Total: 450, Items: torrents[190:210]}, across, "a page across two insert batches keeps the order")

	last, err := store.ListTorrents(ctx, instanceID, activity.ID, 200, 400)
	require.NoError(t, err)
	require.Equal(t, models.ActivityTorrentPage{Total: 450, Items: torrents[400:]}, last)

	past, err := store.ListTorrents(ctx, instanceID, activity.ID, 200, 450)
	require.NoError(t, err)
	require.Equal(t, models.ActivityTorrentPage{Total: 450, Items: []models.ActivityTorrent{}}, past)

	foreign, err := store.ListTorrents(ctx, otherID, activity.ID, 200, 0)
	require.NoError(t, err)
	require.Zero(t, foreign.Total, "another instance cannot read the entry")

	single := createActivityWithTorrents(t, store, instanceID, nil)
	none, err := store.ListTorrents(ctx, instanceID, single.ID, 200, 0)
	require.NoError(t, err)
	require.Equal(t, models.ActivityTorrentPage{Items: []models.ActivityTorrent{}}, none)
}

func checkActivityTorrentsSaveWithTheirEntry(t *testing.T, db *database.DB) {
	ctx := t.Context()
	instanceID := createDialectTestInstance(t, db, "Seedbox")
	store := models.NewAutomationActivityStore(db)
	_, err := db.ExecContext(ctx, `DROP TABLE automation_activity_torrents`)
	require.NoError(t, err)

	activity := &models.AutomationActivity{InstanceID: instanceID, Action: models.ActivityActionTagsChanged, Outcome: models.ActivityOutcomeSuccess}
	require.Error(t, store.Create(ctx, activity, activityTorrents("aa", 3)))
	require.Zero(t, activity.ID)

	listed, err := store.ListByInstance(ctx, instanceID, 10)
	require.NoError(t, err)
	require.Empty(t, listed, "the entry is not saved when its torrents fail")
}

func checkClearActivityHistoryDeletesTorrents(t *testing.T, db *database.DB) {
	ctx := t.Context()
	instanceID := createDialectTestInstance(t, db, "Seedbox")
	otherID := createDialectTestInstance(t, db, "Other")
	store := models.NewAutomationActivityStore(db)

	age := func(activity *models.AutomationActivity, days int) {
		_, err := db.ExecContext(ctx, `UPDATE automation_activity SET created_at = ? WHERE id = ?`,
			storedTimestamp(db, time.Now().UTC().Add(-time.Duration(days)*24*time.Hour)), activity.ID)
		require.NoError(t, err)
	}
	total := func(instanceID int, activity *models.AutomationActivity) int {
		page, err := store.ListTorrents(ctx, instanceID, activity.ID, 200, 0)
		require.NoError(t, err)
		return page.Total
	}

	fresh := createActivityWithTorrents(t, store, instanceID, activityTorrents("aa", 3))
	threeDays := createActivityWithTorrents(t, store, instanceID, activityTorrents("bb", 3))
	age(threeDays, 3)
	tenDays := createActivityWithTorrents(t, store, otherID, activityTorrents("cc", 3))
	age(tenDays, 10)
	otherFresh := createActivityWithTorrents(t, store, otherID, activityTorrents("dd", 3))

	_, err := store.Prune(ctx, 7)
	require.NoError(t, err)
	require.Zero(t, total(otherID, tenDays), "the 7-day cleanup deletes the torrents of its entries")
	require.Equal(t, 3, total(otherID, otherFresh))

	_, err = store.DeleteOlderThan(ctx, instanceID, 1)
	require.NoError(t, err)
	require.Zero(t, total(instanceID, threeDays), "clearing entries older than N days deletes their torrents")
	require.Equal(t, 3, total(instanceID, fresh))

	_, err = store.DeleteOlderThan(ctx, instanceID, 0)
	require.NoError(t, err)
	require.Zero(t, total(instanceID, fresh), "delete all removes every list of the instance")
	require.Equal(t, 3, total(otherID, otherFresh), "delete all keeps the lists of other instances")

	var left int
	require.NoError(t, db.QueryRowContext(ctx, `SELECT COUNT(*) FROM automation_activity_torrents`).Scan(&left))
	require.Equal(t, 3, left, "no orphaned torrents stay behind")
}
