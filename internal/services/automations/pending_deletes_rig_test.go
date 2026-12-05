// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"encoding/json/v2"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

type pendingRig struct {
	t          *testing.T
	svc        *Service
	db         *database.DB
	instanceID int
	stub       *stubQbt
	health     *fakeTrackerHealth
	rules      *models.AutomationStore
	store      *models.PendingDeleteStore
}

func newPendingRig(t *testing.T, torrents string) *pendingRig {
	t.Helper()
	stub := newStubQbt(t, torrents)
	stub.webAPIVersion = webAPIQbit52
	svc, db, instanceIDs := newStubService(t, nil, stub)
	rig := &pendingRig{t: t, svc: svc, db: db, instanceID: instanceIDs[0], stub: stub, health: &fakeTrackerHealth{},
		rules: models.NewAutomationStore(db), store: models.NewPendingDeleteStore(db)}
	rig.setHealth(map[string]qbittorrent.TrackerHealth{
		waitFreshHash: qbittorrent.TrackerHealthUnregistered,
		waitOldHash:   qbittorrent.TrackerHealthUnregistered,
		waitDownHash:  qbittorrent.TrackerHealthDown,
	}, map[string]time.Time{
		waitFreshHash: waitTestNow.Add(-24 * time.Hour),
		waitOldHash:   waitTestNow.Add(-8 * 24 * time.Hour),
		waitDownHash:  waitTestNow.Add(-8 * 24 * time.Hour),
	})
	rig.restart()
	return rig
}

func (r *pendingRig) restart() {
	r.svc = NewService(Config{ApplyTimeout: DefaultConfig().ApplyTimeout}, r.svc.instanceStore, r.rules, models.NewAutomationActivityStore(r.db), nil, r.svc.syncManager, nil, nil, nil, r.svc.backendPool)
	r.svc.trackerHealth = r.health
	r.svc.clock = func() time.Time { return waitTestNow }
	r.svc.SetPendingDeleteStore(r.store)
}

func (r *pendingRig) setHealth(health map[string]qbittorrent.TrackerHealth, since map[string]time.Time) {
	r.health.mu.Lock()
	r.health.snapshot = qbittorrent.NewTrackerHealthSnapshotWithSince(health, since)
	r.health.mu.Unlock()
}

func (r *pendingRig) setTorrents(torrents string) {
	r.t.Helper()
	r.stub.mu.Lock()
	r.stub.torrents = torrents
	r.stub.mu.Unlock()
	client, err := r.svc.syncManager.GetClient(r.t.Context(), r.instanceID)
	require.NoError(r.t, err)
	require.NoError(r.t, client.SyncOwner().Sync(r.t.Context()))
}

func (r *pendingRig) createRule(rule *models.Automation) *models.Automation {
	r.t.Helper()
	rule.ID = 0
	rule.Owner = models.InstanceRuleOwner(r.instanceID)
	stored, err := r.rules.Create(r.t.Context(), rule)
	require.NoError(r.t, err)
	return stored
}

func (r *pendingRig) run(rules ...*models.Automation) []*models.AutomationActivity {
	r.t.Helper()
	activities, err := r.svc.applyRulesForInstance(r.t.Context(), r.instanceID, true, rules, false)
	require.NoError(r.t, err)
	return waitLines(activities)
}

func (r *pendingRig) rows() map[string]time.Time {
	r.t.Helper()
	rows, err := r.store.ListPendingDeletes(r.t.Context(), r.instanceID)
	require.NoError(r.t, err)
	byHash := make(map[string]time.Time, len(rows))
	for _, row := range rows {
		byHash[row.Hash] = row.UnregisteredSince
	}
	return byHash
}

func (r *pendingRig) seed(ruleID int, since map[string]time.Time) {
	r.t.Helper()
	var change models.PendingDeleteChange
	for hash, at := range since {
		change.Put = append(change.Put, models.PendingDelete{RuleID: ruleID, Hash: hash, UnregisteredSince: at})
	}
	require.NoError(r.t, r.store.ApplyPendingDeletes(r.t.Context(), r.instanceID, change))
}

func waitLines(activities []*models.AutomationActivity) []*models.AutomationActivity {
	var lines []*models.AutomationActivity
	for _, activity := range activities {
		if activity.Action == models.ActivityActionUnregisteredWaitStarted || activity.Action == models.ActivityActionUnregisteredWaitEnded {
			lines = append(lines, activity)
		}
	}
	return lines
}

func requireStartedLine(t *testing.T, line *models.AutomationActivity, rule *models.Automation, count int) {
	t.Helper()
	require.Equal(t, models.ActivityActionUnregisteredWaitStarted, line.Action)
	require.Equal(t, models.ActivityOutcomeSuccess, line.Outcome)
	require.Positive(t, line.ID)
	var details waitStartedDetails
	require.NoError(t, json.Unmarshal(line.Details, &details))
	require.Equal(t, waitStartedDetails{Count: count, Rules: []waitRuleCount{{ID: rule.ID, Name: rule.Name, Global: rule.Owner.Global(), Count: count}}}, details)
}

func requireEndedLine(t *testing.T, line *models.AutomationActivity, rule *models.Automation, causes waitEndedCauses) {
	t.Helper()
	require.Equal(t, models.ActivityActionUnregisteredWaitEnded, line.Action)
	var details waitEndedDetails
	require.NoError(t, json.Unmarshal(line.Details, &details))
	count := causes.Stopped + causes.TrackerWorks
	require.Equal(t, waitEndedDetails{Count: count, Causes: causes, Rules: []waitRuleCount{{ID: rule.ID, Name: rule.Name, Global: rule.Owner.Global(), Count: count}}}, details)
}
