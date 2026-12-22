// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"
	"encoding/json/v2"
	"maps"
	"net/url"
	"strings"
	"sync"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/notifications"
	"github.com/autobrr/qui/internal/services/scheduleddelete"
	"github.com/autobrr/qui/pkg/infohash"
)

const (
	scheduledHashA = "5ced0000000000000000000000000000000000a1"
	scheduledHashB = "5ced0000000000000000000000000000000000b2"
	scheduledAdded = int64(1_700_000_000)
)

type scheduledRig struct {
	t          *testing.T
	svc        *Service
	db         *database.DB
	stub       *stubQbt
	pool       *qbittorrent.ClientPool
	module     *scheduleddelete.Module
	notifier   *recordingNotifier
	blocklist  *flakyBlocklist
	instanceID int
}

func scheduledTorrent(fields map[string]any) map[string]any {
	torrent := map[string]any{"name": "Example.Movie.2024.1080p.WEB-DL-GRP", "state": "stalledUP", "progress": 1, "size": 10,
		"save_path": "/data", "content_path": "/data/Example.Movie.2024.1080p.WEB-DL-GRP", "added_on": scheduledAdded}
	maps.Copy(torrent, fields)
	return torrent
}

func newScheduledRig(t *testing.T, torrents map[string]map[string]any) *scheduledRig {
	t.Helper()
	encoded, err := json.Marshal(torrents)
	require.NoError(t, err)
	stub := newStubQbt(t, string(encoded))
	svc, db, instanceIDs, pool := newStubServiceWithPool(t, nil, stub)
	rig := &scheduledRig{t: t, svc: svc, db: db, stub: stub, pool: pool, instanceID: instanceIDs[0]}
	rig.restart()
	pool.AddSyncEventSink(rig)
	return rig
}

func (r *scheduledRig) HandleSyncUpdate(instanceID int, update qbt.SyncUpdate) {
	r.module.HandleSyncUpdate(instanceID, update)
}

func (r *scheduledRig) HandleTorrentsRemoved(instanceID int, hashes []string) {
	r.module.HandleTorrentsRemoved(instanceID, hashes)
}

func (r *scheduledRig) HandleTrackerHealthUpdated(int) {}

func (r *scheduledRig) HandleSyncError(int, error) {}

func (r *scheduledRig) restart() {
	r.t.Helper()
	r.blocklist = &flakyBlocklist{CrossSeedBlocklistStore: models.NewCrossSeedBlocklistStore(r.db)}
	module, err := scheduleddelete.New(r.t.Context(), r.db, r.blocklist)
	require.NoError(r.t, err)
	r.module = module
	r.notifier = &recordingNotifier{}
	r.svc = NewService(Config{ApplyTimeout: DefaultConfig().ApplyTimeout}, r.svc.instanceStore, r.svc.ruleStore, r.svc.activityStore, nil, r.svc.syncManager, r.notifier, nil, nil, r.svc.backendPool)
	r.svc.SetScheduledDeletes(module)
}

func (r *scheduledRig) schedule(terms scheduleddelete.Terms, hashes ...string) {
	r.t.Helper()
	torrents := make([]scheduleddelete.Torrent, 0, len(hashes))
	for _, hash := range hashes {
		torrents = append(torrents, scheduleddelete.Torrent{Hash: hash, AddedOn: scheduledAdded})
	}
	require.NoError(r.t, r.module.Schedule(r.t.Context(), r.instanceID, torrents, terms))
}

func (r *scheduledRig) run() {
	r.t.Helper()
	require.NoError(r.t, r.svc.applyForInstance(r.t.Context(), &models.Instance{ID: r.instanceID}, false))
}

func (r *scheduledRig) sync() {
	r.t.Helper()
	client, err := r.svc.syncManager.GetClient(r.t.Context(), r.instanceID)
	require.NoError(r.t, err)
	require.NoError(r.t, client.SyncOwner().Sync(r.t.Context()))
}

func (r *scheduledRig) deletes() map[string]bool {
	deletes := make(map[string]bool)
	for _, write := range r.stub.recordedWrites() {
		if write.path != "torrents/delete" {
			continue
		}
		for hash := range strings.SplitSeq(write.form.Get("hashes"), "|") {
			deletes[hash] = write.form.Get("deleteFiles") == "true"
		}
	}
	return deletes
}

func (r *scheduledRig) scheduled(hash string) bool {
	_, ok := r.module.Lookup(r.instanceID, hash)
	return ok
}

func scheduleTerms(t *testing.T, seedingTime *int64, ratio *float64, deleteFiles, block bool) scheduleddelete.Terms {
	t.Helper()
	terms, err := scheduleddelete.NewTerms(seedingTime, ratio, deleteFiles, block)
	require.NoError(t, err)
	return terms
}

func TestScheduledDeleteRunDeletesACompleteTorrentThatReachedItsTerms(t *testing.T) {
	tests := map[string]struct {
		torrent     map[string]any
		deleteFiles bool
		want        map[string]bool
	}{
		"seeding time reached, files kept": {map[string]any{"seeding_time": 3600, "ratio": 0.2}, false, map[string]bool{scheduledHashA: false}},
		"ratio reached, files deleted":     {map[string]any{"seeding_time": 60, "ratio": 1.5}, true, map[string]bool{scheduledHashA: true}},
		"ratio just below the terms":       {map[string]any{"seeding_time": 60, "ratio": 1.22}, true, map[string]bool{}},
		"neither reached":                  {map[string]any{"seeding_time": 60, "ratio": 0.2}, true, map[string]bool{}},
		"incomplete with the ratio":        {map[string]any{"progress": 0.5, "state": "downloading", "seeding_time": 0, "ratio": 1.5}, true, map[string]bool{}},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			rig := newScheduledRig(t, map[string]map[string]any{
				scheduledHashA: scheduledTorrent(tt.torrent),
				scheduledHashB: scheduledTorrent(map[string]any{"seeding_time": 3600, "ratio": 5}),
			})
			rig.schedule(scheduleTerms(t, new(int64(1800)), new(1.25), tt.deleteFiles, false), scheduledHashA)

			rig.run()

			require.Equal(t, tt.want, rig.deletes(), "an instance with no stored rules runs its schedules, and an unscheduled torrent stays")
			_, deleted := tt.want[scheduledHashA]
			require.Equal(t, !deleted, rig.scheduled(scheduledHashA), "the delete drops the schedule, and a torrent that stays keeps it")
		})
	}
}

func TestScheduledDeleteRunDecidesTheFilesOverAStoredDeleteRule(t *testing.T) {
	rig := newScheduledRig(t, map[string]map[string]any{
		scheduledHashA: scheduledTorrent(map[string]any{"seeding_time": 3600}),
	})
	_, err := rig.svc.ruleStore.Create(t.Context(), &models.Automation{
		Owner: models.InstanceRuleOwner(rig.instanceID), Name: "remove seeded", TrackerPattern: "*", Enabled: true,
		Conditions: &models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, Mode: DeleteModeWithFiles,
			Condition: &models.RuleCondition{Field: models.FieldSeedingTime, Operator: models.OperatorGreaterThan, Value: "0"}}},
	})
	require.NoError(t, err)
	rig.schedule(scheduleTerms(t, new(int64(60)), nil, false, false), scheduledHashA)

	rig.run()

	require.Equal(t, map[string]bool{scheduledHashA: false}, rig.deletes())
}

func TestScheduledDeleteRunWritesActivityAndNotifiesUnderItsName(t *testing.T) {
	rig := newScheduledRig(t, map[string]map[string]any{
		scheduledHashA: scheduledTorrent(map[string]any{"seeding_time": 3600}),
		scheduledHashB: scheduledTorrent(map[string]any{"seeding_time": 3600}),
	})
	rig.schedule(scheduleTerms(t, new(int64(60)), nil, true, false), scheduledHashA)
	rig.schedule(scheduleTerms(t, new(int64(120)), nil, true, false), scheduledHashB)

	rig.run()

	activities, err := rig.svc.activityStore.ListByInstance(t.Context(), rig.instanceID, 10)
	require.NoError(t, err)
	require.Len(t, activities, 2)
	ruleIDs := make(map[int]string)
	for _, activity := range activities {
		require.Equal(t, models.ActivityActionDeletedCondition, activity.Action)
		require.Equal(t, scheduledDeleteRuleName, activity.RuleName)
		require.Negative(t, *activity.RuleID, "an Activity entry of a Scheduled delete names no stored rule")
		ruleIDs[*activity.RuleID] = activity.Hash
	}
	require.Len(t, ruleIDs, 2, "each set of terms has its own rule")

	require.Len(t, rig.notifier.events, 1)
	require.Equal(t, notifications.EventAutomationsActionsApplied, rig.notifier.events[0].Type)
	for _, rule := range rig.notifier.events[0].Automations.Rules {
		require.Equal(t, scheduledDeleteRuleName, rule.RuleName)
	}
}

func TestScheduledDeleteOfAHeldTorrentWaitsForALaterRun(t *testing.T) {
	rig := newScheduledRig(t, map[string]map[string]any{
		scheduledHashA: scheduledTorrent(map[string]any{"seeding_time": 3600}),
	})
	rig.schedule(scheduleTerms(t, new(int64(60)), nil, false, false), scheduledHashA)
	held, err := infohash.Parse(scheduledHashA)
	require.NoError(t, err)
	rig.svc.syncManager.SetHolds(gateHolds{held: held})

	rig.run()

	require.Empty(t, rig.deletes())
	require.True(t, rig.scheduled(scheduledHashA))

	rig.svc.syncManager.SetHolds(nil)
	rig.restart()
	rig.run()

	require.Equal(t, map[string]bool{scheduledHashA: false}, rig.deletes(), "the schedule survives a restart and the next run deletes")
}

func TestScheduledDeleteBlocksTheHashOnlyAfterTheDelete(t *testing.T) {
	tests := map[string]struct {
		block bool
		want  []string
	}{
		"deleted with the block":    {true, []string{scheduledHashA}},
		"deleted without the block": {false, []string{}},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			rig := newScheduledRig(t, map[string]map[string]any{
				scheduledHashA: scheduledTorrent(map[string]any{"seeding_time": 3600}),
			})
			rig.schedule(scheduleTerms(t, new(int64(60)), nil, true, tt.block), scheduledHashA)

			rig.run()

			entries, err := models.NewCrossSeedBlocklistStore(rig.db).List(t.Context(), rig.instanceID)
			require.NoError(t, err)
			blocked := make([]string, 0, len(entries))
			for _, entry := range entries {
				blocked = append(blocked, entry.InfoHash)
			}
			require.Equal(t, tt.want, blocked)
		})
	}
}

func TestScheduledDeleteRowGoesWhenQBittorrentRemovesTheTorrent(t *testing.T) {
	rig := newScheduledRig(t, map[string]map[string]any{
		scheduledHashA: scheduledTorrent(map[string]any{"seeding_time": 60}),
		scheduledHashB: scheduledTorrent(map[string]any{"seeding_time": 60}),
	})
	rig.sync()
	rig.schedule(scheduleTerms(t, new(int64(3600)), nil, false, false), scheduledHashA, scheduledHashB)

	encoded, err := json.Marshal(map[string]map[string]any{scheduledHashB: scheduledTorrent(map[string]any{"seeding_time": 60})})
	require.NoError(t, err)
	rig.stub.mu.Lock()
	rig.stub.torrents = string(encoded)
	rig.stub.mu.Unlock()
	rig.sync()
	require.True(t, rig.scheduled(scheduledHashA), "a full list that leaves the torrent out keeps its schedule")

	rig.stub.mu.Lock()
	rig.stub.maindata = `{"rid":2,"full_update":false,"torrents":{"` + scheduledHashB + `":{"seeding_time":61}},"torrents_removed":["` + scheduledHashA + `"]}`
	rig.stub.mu.Unlock()
	rig.sync()
	require.False(t, rig.scheduled(scheduledHashA), "the removal that qBittorrent reports drops the schedule")
	require.True(t, rig.scheduled(scheduledHashB))

	rig.stub.mu.Lock()
	rig.stub.maindata = `{"rid":3,"full_update":false,"torrents_removed":["` + scheduledHashB + `"]}`
	rig.stub.mu.Unlock()
	rig.sync()
	require.False(t, rig.scheduled(scheduledHashB), "the removal of the last torrent drops its schedule")
}

func TestScheduledDeleteDoesNotFollowATorrentThatWasAddedAgain(t *testing.T) {
	rig := newScheduledRig(t, map[string]map[string]any{
		scheduledHashA: scheduledTorrent(map[string]any{"seeding_time": 3600, "added_on": scheduledAdded + 600}),
	})
	rig.schedule(scheduleTerms(t, new(int64(60)), nil, true, false), scheduledHashA)

	rig.run()

	require.Empty(t, rig.deletes())
	require.False(t, rig.scheduled(scheduledHashA))
}

func TestScheduledDeleteIsNotPartOfRunNow(t *testing.T) {
	rig := newScheduledRig(t, map[string]map[string]any{
		scheduledHashA: scheduledTorrent(map[string]any{"seeding_time": 3600}),
	})
	rig.schedule(scheduleTerms(t, new(int64(60)), nil, false, false), scheduledHashA)

	require.NoError(t, rig.svc.ApplyOnceForInstance(t.Context(), rig.instanceID))

	require.Empty(t, rig.deletes())
	require.True(t, rig.scheduled(scheduledHashA))
}

func TestScheduledDeleteRunSendsNothingForAnInstanceWithNoSchedule(t *testing.T) {
	torrents, err := json.Marshal(map[string]map[string]any{scheduledHashA: scheduledTorrent(map[string]any{"seeding_time": 3600})})
	require.NoError(t, err)
	scheduledStub, quietStub := newStubQbt(t, string(torrents)), newStubQbt(t, string(torrents))
	svc, db, instanceIDs := newStubService(t, nil, scheduledStub, quietStub)
	module, err := scheduleddelete.New(t.Context(), db, models.NewCrossSeedBlocklistStore(db))
	require.NoError(t, err)
	svc.SetScheduledDeletes(module)
	terms := scheduleTerms(t, new(int64(60)), nil, false, false)
	require.NoError(t, module.Schedule(t.Context(), instanceIDs[0], []scheduleddelete.Torrent{{Hash: scheduledHashA, AddedOn: scheduledAdded}}, terms))

	require.NoError(t, svc.applyForInstance(t.Context(), &models.Instance{ID: instanceIDs[1]}, false))

	quietStub.mu.Lock()
	defer quietStub.mu.Unlock()
	require.Zero(t, quietStub.requests, "no rule is built for the instance, so the run reads nothing")
}

type changedAfterList struct {
	*scheduleddelete.Module
	change func()
}

func (c changedAfterList) List(instanceID int) []scheduleddelete.Schedule {
	schedules := c.Module.List(instanceID)
	c.change()
	return schedules
}

func TestScheduledDeleteRunLeavesATorrentWhoseScheduleChangedDuringTheRun(t *testing.T) {
	tests := map[string]struct {
		change   func(rig *scheduledRig)
		nextRun  map[string]bool
		schedule bool
	}{
		"cancelled": {func(rig *scheduledRig) {
			require.NoError(t, rig.module.Cancel(t.Context(), rig.instanceID, []string{scheduledHashA}))
		}, map[string]bool{}, false},
		"scheduled again to delete the files too": {func(rig *scheduledRig) {
			rig.schedule(scheduleTerms(t, new(int64(60)), nil, true, false), scheduledHashA)
		}, map[string]bool{scheduledHashA: true}, true},
		"added again and scheduled on the same terms": {func(rig *scheduledRig) {
			require.NoError(t, rig.module.Schedule(t.Context(), rig.instanceID,
				[]scheduleddelete.Torrent{{Hash: scheduledHashA, AddedOn: scheduledAdded + 600}}, scheduleTerms(t, new(int64(60)), nil, false, false)))
		}, map[string]bool{}, false},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			rig := newScheduledRig(t, map[string]map[string]any{
				scheduledHashA: scheduledTorrent(map[string]any{"seeding_time": 3600}),
			})
			rig.schedule(scheduleTerms(t, new(int64(60)), nil, false, false), scheduledHashA)
			rig.svc.SetScheduledDeletes(changedAfterList{Module: rig.module, change: func() { tt.change(rig) }})

			rig.run()

			require.Empty(t, rig.deletes(), "the run deletes nothing on terms that changed after it read them")
			require.Equal(t, tt.schedule, rig.scheduled(scheduledHashA))

			rig.restart()
			rig.run()
			require.Equal(t, tt.nextRun, rig.deletes())
		})
	}
}

func TestScheduledDeleteBlocksTheHashOfAnEarlierBatchWhenTheRunIsCancelled(t *testing.T) {
	rig := newScheduledRig(t, map[string]map[string]any{
		scheduledHashA: scheduledTorrent(map[string]any{"seeding_time": 3600}),
		scheduledHashB: scheduledTorrent(map[string]any{"seeding_time": 3600}),
	})
	rig.schedule(scheduleTerms(t, new(int64(60)), nil, false, true), scheduledHashA)
	rig.schedule(scheduleTerms(t, new(int64(120)), nil, false, true), scheduledHashB)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var deletes int
	rig.stub.mu.Lock()
	rig.stub.refuse = func(path string, _ url.Values) bool {
		if path != "torrents/delete" {
			return false
		}
		deletes++
		if deletes == 1 {
			return false
		}
		cancel()
		return true
	}
	rig.stub.mu.Unlock()

	_ = rig.svc.applyForInstance(ctx, &models.Instance{ID: rig.instanceID}, false)

	deleted := rig.deletes()
	require.Len(t, deleted, 1)
	entries, err := models.NewCrossSeedBlocklistStore(rig.db).List(t.Context(), rig.instanceID)
	require.NoError(t, err)
	require.Len(t, entries, 1, "the hash that the run deleted goes on the Blocklist after the run was cancelled")
	_, ok := deleted[entries[0].InfoHash]
	require.True(t, ok)
}

type aloneAtCheck struct {
	*scheduleddelete.Module
	once sync.Once
	run  func()
}

func (a *aloneAtCheck) Lookup(instanceID int, hash string) (scheduleddelete.Schedule, bool) {
	schedule, ok := a.Module.Lookup(instanceID, hash)
	a.once.Do(a.run)
	return schedule, ok
}

func TestScheduledDeleteChecksTheScheduleWhileItHoldsTheInstance(t *testing.T) {
	rig := newScheduledRig(t, map[string]map[string]any{
		scheduledHashA: scheduledTorrent(map[string]any{"seeding_time": 3600}),
	})
	rig.schedule(scheduleTerms(t, new(int64(60)), nil, true, false), scheduledHashA)
	var cancelled bool
	rig.svc.SetScheduledDeletes(&aloneAtCheck{Module: rig.module, run: func() {
		ran, err := rig.svc.syncManager.TryRunAlone(rig.instanceID, func() error {
			return rig.module.Cancel(t.Context(), rig.instanceID, []string{scheduledHashA})
		})
		require.NoError(t, err)
		cancelled = ran
	}})

	rig.run()

	require.False(t, cancelled && len(rig.deletes()) > 0, "a cancel that runs alone on the instance after the check is not followed by the delete")
}

func TestScheduledDeleteRunDoesNotCountAnInfiniteRatioAsReached(t *testing.T) {
	rig := newScheduledRig(t, map[string]map[string]any{
		scheduledHashA: scheduledTorrent(map[string]any{"seeding_time": 3600, "ratio": -1}),
		scheduledHashB: scheduledTorrent(map[string]any{"seeding_time": 3600, "ratio": -1}),
	})
	rig.schedule(scheduleTerms(t, nil, new(1.0), false, false), scheduledHashA)
	rig.schedule(scheduleTerms(t, new(int64(60)), new(1.0), false, false), scheduledHashB)

	rig.run()

	require.Equal(t, map[string]bool{scheduledHashB: false}, rig.deletes(),
		"qBittorrent reports an infinite ratio as -1: a ratio alone is never reached, and the seeding time still is")
	require.True(t, rig.scheduled(scheduledHashA))
}
