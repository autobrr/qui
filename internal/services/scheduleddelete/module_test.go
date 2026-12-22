// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package scheduleddelete_test

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/scheduleddelete"
	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/pkg/infohash"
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

func TestScheduledDeleteKeepsTheOwedBlockAcrossARestartSQLite(t *testing.T) {
	checkScheduledDeleteKeepsTheOwedBlockAcrossARestart(t, testdb.NewMigratedSQLite(t, "scheduled-deletes-owed"))
}

func TestScheduledDeleteKeepsTheOwedBlockAcrossARestartPostgresIntegration(t *testing.T) {
	checkScheduledDeleteKeepsTheOwedBlockAcrossARestart(t, testdb.NewMigratedPostgres(t, "scheduled-deletes-owed"))
}

func checkScheduledDeleteKeepsTheOwedBlockAcrossARestart(t *testing.T, db *database.DB) {
	t.Helper()
	instances, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	instance, err := instances.Create(t.Context(), "stub", "http://127.0.0.1:1", "", "", nil, nil, false, nil)
	require.NoError(t, err)
	blocklist := models.NewCrossSeedBlocklistStore(db)
	open := func() *scheduleddelete.Module {
		module, err := scheduleddelete.New(t.Context(), db, blocklist)
		require.NoError(t, err)
		return module
	}
	block, err := scheduleddelete.NewTerms(new(int64(60)), nil, false, true)
	require.NoError(t, err)
	keep, err := scheduleddelete.NewTerms(new(int64(60)), nil, false, false)
	require.NoError(t, err)
	blocked := scheduleddelete.Torrent{Hash: hashA, AddedOn: 100}
	kept := scheduleddelete.Torrent{Hash: hashB, AddedOn: 200}
	alsoBlocked := scheduleddelete.Torrent{Hash: hashC, AddedOn: 300}

	module := open()
	require.NoError(t, module.Schedule(t.Context(), instance.ID, []scheduleddelete.Torrent{blocked, alsoBlocked}, block))
	require.NoError(t, module.Schedule(t.Context(), instance.ID, []scheduleddelete.Torrent{kept}, keep))
	require.NoError(t, module.MarkBlocksOwed(t.Context(), instance.ID, []scheduleddelete.Deletion{
		{Torrent: blocked, Name: "Example.Show.S01.1080p.WEB-DL-GRP"},
		{Torrent: kept},
		{Torrent: alsoBlocked, Name: "Example.Show.S02.1080p.WEB-DL-GRP"},
	}))

	module = open()
	require.ElementsMatch(t, []scheduleddelete.Torrent{blocked, alsoBlocked}, module.Owed(instance.ID), "each mark survives a restart and a schedule with no block gets none")

	module.Deleted(t.Context(), instance.ID, []scheduleddelete.Torrent{blocked, kept, alsoBlocked})

	entries, err := blocklist.List(t.Context(), instance.ID)
	require.NoError(t, err)
	names := make(map[string]string, len(entries))
	for _, entry := range entries {
		names[entry.InfoHash] = entry.Name
	}
	require.Equal(t, map[string]string{hashA: "Example.Show.S01.1080p.WEB-DL-GRP", hashC: "Example.Show.S02.1080p.WEB-DL-GRP"}, names, "the restart keeps the name for the Blocklist")
	require.Empty(t, open().List(instance.ID))

	require.NoError(t, module.Schedule(t.Context(), instance.ID, []scheduleddelete.Torrent{blocked}, block))
	require.NoError(t, module.MarkBlocksOwed(t.Context(), instance.ID, []scheduleddelete.Deletion{{Torrent: blocked}}))
	require.NoError(t, module.Schedule(t.Context(), instance.ID, []scheduleddelete.Torrent{blocked}, block))
	require.Empty(t, module.Owed(instance.ID), "a new schedule clears the mark")
	require.Empty(t, open().Owed(instance.ID), "a new schedule clears the stored mark")
}

type markDuringWrite struct {
	*models.CrossSeedBlocklistStore
	once sync.Once
	mark func()
}

func (b *markDuringWrite) Upsert(ctx context.Context, instanceID int, hash infohash.Hash, note string, torrent models.BlockedTorrent) (*models.CrossSeedBlocklistEntry, error) {
	b.once.Do(b.mark)
	return b.CrossSeedBlocklistStore.Upsert(ctx, instanceID, hash, note, torrent)
}

func TestScheduledDeleteKeepsARowMarkedWhileTheSyncDropsIt(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "scheduled-deletes-marked-during-drop")
	instances, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	instance, err := instances.Create(t.Context(), "stub", "http://127.0.0.1:1", "", "", nil, nil, false, nil)
	require.NoError(t, err)
	store := models.NewCrossSeedBlocklistStore(db)
	blocklist := &markDuringWrite{CrossSeedBlocklistStore: store}
	module, err := scheduleddelete.New(t.Context(), db, blocklist)
	require.NoError(t, err)
	terms, err := scheduleddelete.NewTerms(new(int64(60)), nil, false, true)
	require.NoError(t, err)
	first := scheduleddelete.Torrent{Hash: hashA, AddedOn: 100}
	second := scheduleddelete.Torrent{Hash: hashB, AddedOn: 200}
	require.NoError(t, module.Schedule(t.Context(), instance.ID, []scheduleddelete.Torrent{first, second}, terms))
	require.NoError(t, module.MarkBlocksOwed(t.Context(), instance.ID, []scheduleddelete.Deletion{{Torrent: first}}))
	blocklist.mark = func() {
		require.NoError(t, module.MarkBlocksOwed(t.Context(), instance.ID, []scheduleddelete.Deletion{{Torrent: second}}))
	}

	module.HandleTorrentsRemoved(instance.ID, []string{hashA, hashB})

	require.Equal(t, []scheduleddelete.Torrent{second}, module.Owed(instance.ID), "a mark saved while the sync wrote the other blocks keeps its row")
	module.Deleted(t.Context(), instance.ID, []scheduleddelete.Torrent{second})
	entries, err := store.List(t.Context(), instance.ID)
	require.NoError(t, err)
	require.Len(t, entries, 2)
	require.Empty(t, module.List(instance.ID))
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

	module.Deleted(t.Context(), instance.ID, []scheduleddelete.Torrent{first})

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
		hashB: {AddedOn: 200, Row: &qbittorrent.ScheduledDeleteRow{Ratio: 1.5, BlockCrossSeeds: true}},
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

func TestRemovedStreamLeavesTheReplacementScheduleAlone(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "scheduled-deletes-stream")
	instances, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v2/app/webapiVersion", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("2.11.4"))
	})
	var started atomic.Bool
	mux.HandleFunc("GET /api/v2/sync/events", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		if !started.Swap(true) {
			_, _ = fmt.Fprintf(w, "event: maindata\nid: 1\ndata: "+`{"rid":1,"full_update":true,"torrents":{"%s":{"name":"track","added_on":100,"amount_left":100,"state":"downloading"}}}`+"\n\n", hashA)
			_, _ = fmt.Fprintf(w, "event: maindata\nid: 2\ndata: "+`{"rid":2,"torrents":{"%s":{"amount_left":0,"completion_on":1700000000,"state":"uploading"}}}`+"\n\n", hashA)
		} else {
			_, _ = fmt.Fprintf(w, "event: maindata\nid: 1\ndata: "+`{"rid":1,"full_update":true,"torrents":{"%s":{"name":"track","added_on":200}}}`+"\n\n", hashA)
		}
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	})
	server := httptest.NewServer(mux)
	defer server.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	instance, err := instances.Create(ctx, "stream", server.URL, "", "", nil, nil, false, nil)
	require.NoError(t, err)
	pool, err := qbittorrent.NewClientPool(instances, models.NewInstanceErrorStore(db), time.Second)
	require.NoError(t, err)
	defer pool.Close()
	module, err := scheduleddelete.New(ctx, db, models.NewCrossSeedBlocklistStore(db))
	require.NoError(t, err)
	pool.AddSyncEventSink(module)
	completing := make(chan struct{})
	hold, release := context.WithCancel(ctx)
	defer release()
	pool.SetTorrentCompletionHandler(func(context.Context, int, qbt.Torrent) {
		close(completing)
		<-hold.Done()
	}, nil)
	old, err := pool.GetClient(ctx, instance.ID)
	require.NoError(t, err)
	select {
	case <-completing:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	terms, err := scheduleddelete.NewTerms(new(int64(60)), nil, false, false)
	require.NoError(t, err)
	require.NoError(t, module.Schedule(ctx, instance.ID, []scheduleddelete.Torrent{{Hash: hashA, AddedOn: 100}}, terms))
	pool.RemoveClient(instance.ID)
	_, err = pool.GetClient(ctx, instance.ID)
	require.NoError(t, err)
	require.Empty(t, module.List(instance.ID), "the replacement reports a different torrent")
	again := scheduleddelete.Torrent{Hash: hashA, AddedOn: 200}
	require.NoError(t, module.Schedule(ctx, instance.ID, []scheduleddelete.Torrent{again}, terms))
	release()
	old.SyncOwner().Wait()

	reloaded, err := scheduleddelete.New(ctx, db, models.NewCrossSeedBlocklistStore(db))
	require.NoError(t, err)
	schedule, ok := reloaded.Lookup(instance.ID, hashA)
	require.True(t, ok, "the old stream dropped the replacement's scheduled delete")
	require.Equal(t, again, schedule.Torrent)
}
