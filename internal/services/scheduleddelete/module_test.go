// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package scheduleddelete_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/scheduleddelete"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

const (
	hashA = "5ced0000000000000000000000000000000000a1"
	hashB = "5ced0000000000000000000000000000000000b2"
	hashC = "5ced0000000000000000000000000000000000c3"
)

func TestScheduledDeletesAreKeptReplacedAndCancelledSQLite(t *testing.T) {
	checkScheduledDeletesAreKeptReplacedAndCancelled(t, testdb.NewMigratedSQLite(t, "scheduled-deletes"))
}

func TestScheduledDeletesAreKeptReplacedAndCancelledPostgresIntegration(t *testing.T) {
	checkScheduledDeletesAreKeptReplacedAndCancelled(t, testdb.NewMigratedPostgres(t, "scheduled-deletes"))
}

func checkScheduledDeletesAreKeptReplacedAndCancelled(t *testing.T, db *database.DB) {
	t.Helper()
	instances, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	instance, err := instances.Create(t.Context(), "stub", "http://127.0.0.1:1", "", "", nil, nil, false, nil)
	require.NoError(t, err)
	open := func() *scheduleddelete.Module {
		module, err := scheduleddelete.New(t.Context(), db, models.NewCrossSeedBlocklistStore(db))
		require.NoError(t, err)
		return module
	}
	seeded, err := scheduleddelete.NewTerms(new(int64(7*24*3600)), nil, true, true)
	require.NoError(t, err)
	ratio, err := scheduleddelete.NewTerms(nil, new(1.5), false, false)
	require.NoError(t, err)

	module := open()
	require.NoError(t, module.Schedule(t.Context(), instance.ID, []scheduleddelete.Torrent{{Hash: hashA, AddedOn: 100}, {Hash: hashB, AddedOn: 200}, {Hash: hashC, AddedOn: 300}}, seeded))
	require.NoError(t, module.Schedule(t.Context(), instance.ID, []scheduleddelete.Torrent{{Hash: hashB, AddedOn: 200}}, ratio))
	require.NoError(t, module.Cancel(t.Context(), instance.ID, []string{hashA, hashC}))

	for name, module := range map[string]*scheduleddelete.Module{"before a restart": module, "after a restart": open()} {
		t.Run(name, func(t *testing.T) {
			schedules := module.List(instance.ID)
			require.Len(t, schedules, 1)
			require.Equal(t, scheduleddelete.Torrent{Hash: hashB, AddedOn: 200}, schedules[0].Torrent)
			require.Equal(t, ratio, schedules[0].Terms, "a second schedule replaces the terms")
			_, cancelled := module.Lookup(instance.ID, hashA)
			require.False(t, cancelled)
		})
	}

	_, err = db.ExecContext(t.Context(), `INSERT INTO scheduled_deletes (instance_id, torrent_hash, added_on) VALUES (?, ?, ?)`, instance.ID, hashC, 300)
	require.Error(t, err, "the table refuses a row with neither a seeding time nor a ratio")

	require.NoError(t, instances.Delete(t.Context(), instance.ID))
	require.Empty(t, open().List(instance.ID), "the rows go with their instance")
}

func TestScheduledDeleteKeepsTheScheduleOfATorrentAddedAgain(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "scheduled-deletes-again")
	instances, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	instance, err := instances.Create(t.Context(), "stub", "http://127.0.0.1:1", "", "", nil, nil, false, nil)
	require.NoError(t, err)
	module, err := scheduleddelete.New(t.Context(), db, models.NewCrossSeedBlocklistStore(db))
	require.NoError(t, err)
	terms, err := scheduleddelete.NewTerms(new(int64(60)), nil, false, false)
	require.NoError(t, err)
	first := scheduleddelete.Torrent{Hash: hashA, AddedOn: 100}
	require.NoError(t, module.Schedule(t.Context(), instance.ID, []scheduleddelete.Torrent{first}, terms))
	again := scheduleddelete.Torrent{Hash: hashA, AddedOn: 200}
	require.NoError(t, module.Schedule(t.Context(), instance.ID, []scheduleddelete.Torrent{again}, terms))

	module.Deleted(t.Context(), instance.ID, []scheduleddelete.Deleted{{Torrent: first, Terms: terms}})

	schedule, ok := module.Lookup(instance.ID, hashA)
	require.True(t, ok, "the delete of the first torrent leaves the schedule of the torrent added again")
	require.Equal(t, again, schedule.Torrent)
}

func TestScheduledDeleteRowsFollowEachChangeAndAnnounceIt(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "scheduled-deletes-rows")
	instances, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	instance, err := instances.Create(t.Context(), "stub", "http://127.0.0.1:1", "", "", nil, nil, false, nil)
	require.NoError(t, err)
	open := func() *scheduleddelete.Module {
		module, err := scheduleddelete.New(t.Context(), db, models.NewCrossSeedBlocklistStore(db))
		require.NoError(t, err)
		return module
	}
	module := open()
	var changed []int
	module.OnChange(func(instanceID int) { changed = append(changed, instanceID) })
	week, err := scheduleddelete.NewTerms(new(int64(7*86400)), nil, true, false)
	require.NoError(t, err)
	ratio, err := scheduleddelete.NewTerms(nil, new(1.5), false, true)
	require.NoError(t, err)

	require.Nil(t, module.ScheduledDeletes(instance.ID))

	require.NoError(t, module.Schedule(t.Context(), instance.ID, []scheduleddelete.Torrent{{Hash: hashA, AddedOn: 100}, {Hash: hashB, AddedOn: 200}}, week))
	before := module.ScheduledDeletes(instance.ID)
	require.NoError(t, module.Schedule(t.Context(), instance.ID, []scheduleddelete.Torrent{{Hash: hashB, AddedOn: 200}}, ratio))
	require.NoError(t, module.Cancel(t.Context(), instance.ID, []string{hashA}))
	require.Equal(t, []int{instance.ID, instance.ID, instance.ID}, changed, "each change announces its instance")

	want := map[string]qbittorrent.ScheduledDelete{
		hashB: {AddedOn: 200, Row: &qbittorrent.ScheduledDeleteRow{Ratio: 1.5}},
	}
	require.Equal(t, want, module.ScheduledDeletes(instance.ID))
	require.Equal(t, want, open().ScheduledDeletes(instance.ID), "a restart reads the rows back")
	require.Equal(t, map[string]qbittorrent.ScheduledDelete{
		hashA: {AddedOn: 100, Row: &qbittorrent.ScheduledDeleteRow{SeedingTimeSeconds: 7 * 86400, DeleteFiles: true}},
		hashB: {AddedOn: 200, Row: &qbittorrent.ScheduledDeleteRow{SeedingTimeSeconds: 7 * 86400, DeleteFiles: true}},
	}, before, "a later change leaves the rows that a reader already holds")

	module.HandleTorrentsRemoved(instance.ID, []string{hashB})
	require.Nil(t, module.ScheduledDeletes(instance.ID))
	require.Len(t, changed, 4, "a torrent removed in qBittorrent announces the change too")
}
