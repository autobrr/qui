// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models_test

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestPendingDeleteStoreKeepsRowsPerRule(t *testing.T) {
	forceNonUTCLocal(t)
	runPendingDeleteStore(t, testdb.NewMigratedSQLite(t, "pending-deletes"))
}

func TestPendingDeleteStoreKeepsRowsPerRulePostgresIntegration(t *testing.T) {
	runPendingDeleteStore(t, testdb.NewMigratedPostgres(t, "pending-deletes"))
}

func pendingDeleteRule(t *testing.T, rules *models.AutomationStore, instanceID int, name string) *models.Automation {
	t.Helper()
	rule, err := rules.Create(t.Context(), &models.Automation{Owner: models.InstanceRuleOwner(instanceID), Name: name, Enabled: true, TrackerPattern: "*",
		Conditions: &models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, Mode: "delete",
			Condition: &models.RuleCondition{Field: models.FieldRatio, Operator: models.OperatorGreaterThan, Value: "2"}}}})
	require.NoError(t, err)
	return rule
}

func pendingHashes(t *testing.T, store *models.PendingDeleteStore, instanceID int) map[int][]string {
	t.Helper()
	rows, err := store.ListPendingDeletes(t.Context(), instanceID)
	require.NoError(t, err)
	byRule := make(map[int][]string)
	for _, row := range rows {
		byRule[row.RuleID] = append(byRule[row.RuleID], row.Hash)
	}
	for _, hashes := range byRule {
		slices.Sort(hashes)
	}
	return byRule
}

func runPendingDeleteStore(t *testing.T, db *database.DB) {
	t.Helper()
	ctx := t.Context()

	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	first, err := instances.Create(ctx, "first", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	second, err := instances.Create(ctx, "second", "http://localhost:8081", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	rules := models.NewAutomationStore(db)
	ruleA := pendingDeleteRule(t, rules, first.ID, "a")
	ruleB := pendingDeleteRule(t, rules, first.ID, "b")
	ruleC := pendingDeleteRule(t, rules, second.ID, "c")

	store := models.NewPendingDeleteStore(db)
	at := time.Date(2026, 11, 20, 9, 30, 15, 0, time.FixedZone("CET", 3600))
	many := make([]models.PendingDelete, 0, 450)
	for i := range 450 {
		many = append(many, models.PendingDelete{RuleID: ruleA.ID, Hash: fmt.Sprintf("%040x", i), UnregisteredSince: at.Add(time.Duration(i) * time.Second)})
	}
	activity := &models.AutomationActivity{InstanceID: first.ID, Action: models.ActivityActionUnregisteredWaitStarted, Outcome: models.ActivityOutcomeSuccess, Details: []byte(`{"count":451}`)}
	require.NoError(t, store.ApplyPendingDeletes(ctx, first.ID, models.PendingDeleteChange{
		Put:        append(many, models.PendingDelete{RuleID: ruleB.ID, Hash: fmt.Sprintf("%040x", 1), UnregisteredSince: at}),
		Activities: []models.ActivityWithTorrents{{Activity: activity}},
	}))
	require.Positive(t, activity.ID, "the line gets its id after the commit")
	require.NoError(t, store.ApplyPendingDeletes(ctx, second.ID, models.PendingDeleteChange{
		Put: []models.PendingDelete{{RuleID: ruleC.ID, Hash: "ab", UnregisteredSince: at}},
	}))

	rows, err := store.ListPendingDeletes(ctx, first.ID)
	require.NoError(t, err)
	require.Len(t, rows, 451)
	idx := slices.IndexFunc(rows, func(row models.PendingDelete) bool {
		return row.RuleID == ruleA.ID && row.Hash == fmt.Sprintf("%040x", 5)
	})
	require.True(t, rows[idx].UnregisteredSince.Equal(at.Add(5*time.Second)))
	require.Equal(t, time.UTC, rows[idx].UnregisteredSince.Location())

	activities, err := models.NewAutomationActivityStore(db).ListByInstance(ctx, first.ID, 10)
	require.NoError(t, err)
	require.Len(t, activities, 1)
	require.Equal(t, models.ActivityActionUnregisteredWaitStarted, activities[0].Action)

	later := at.Add(time.Hour)
	removed := make([]models.PendingDelete, 0, 449)
	for i := range 450 {
		if i != 5 {
			removed = append(removed, models.PendingDelete{RuleID: ruleA.ID, Hash: fmt.Sprintf("%040x", i)})
		}
	}
	require.NoError(t, store.ApplyPendingDeletes(ctx, first.ID, models.PendingDeleteChange{Remove: removed}))
	require.NoError(t, store.ApplyPendingDeletes(ctx, first.ID, models.PendingDeleteChange{
		Put: []models.PendingDelete{{RuleID: ruleA.ID, Hash: fmt.Sprintf("%040x", 5), UnregisteredSince: later}},
	}))
	rows, err = store.ListPendingDeletes(ctx, first.ID)
	require.NoError(t, err)
	require.Len(t, rows, 2)
	for _, row := range rows {
		if row.RuleID == ruleA.ID {
			require.True(t, row.UnregisteredSince.Equal(later))
		}
	}
	require.Equal(t, map[int][]string{ruleA.ID: {fmt.Sprintf("%040x", 5)}, ruleB.ID: {fmt.Sprintf("%040x", 1)}}, pendingHashes(t, store, first.ID),
		"a remove of rule a keeps the same torrent under rule b")

	require.NoError(t, rules.Delete(ctx, models.InstanceRuleOwner(first.ID), ruleA.ID))
	require.Equal(t, map[int][]string{ruleB.ID: {fmt.Sprintf("%040x", 1)}}, pendingHashes(t, store, first.ID))

	require.Len(t, pendingHashes(t, store, second.ID), 1)
	require.NoError(t, instances.Delete(ctx, second.ID))
	require.Empty(t, pendingHashes(t, store, second.ID))
}

func TestPendingDeleteStoreKeepsOneWaitPerInstance(t *testing.T) {
	runPendingDeleteWaitPerInstance(t, testdb.NewMigratedSQLite(t, "pending-deletes-per-instance"))
}

func TestPendingDeleteStoreKeepsOneWaitPerInstancePostgresIntegration(t *testing.T) {
	runPendingDeleteWaitPerInstance(t, testdb.NewMigratedPostgres(t, "pending-deletes-per-instance"))
}

func runPendingDeleteWaitPerInstance(t *testing.T, db *database.DB) {
	t.Helper()
	ctx := t.Context()

	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	first, err := instances.Create(ctx, "first", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	second, err := instances.Create(ctx, "second", "http://localhost:8081", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	rule := pendingDeleteRule(t, models.NewAutomationStore(db), first.ID, "a")

	store := models.NewPendingDeleteStore(db)
	hash := fmt.Sprintf("%040x", 7)
	firstSince := time.Date(2026, 11, 20, 9, 0, 0, 0, time.UTC)
	secondSince := firstSince.Add(time.Hour)
	require.NoError(t, store.ApplyPendingDeletes(ctx, first.ID, models.PendingDeleteChange{
		Put: []models.PendingDelete{{RuleID: rule.ID, Hash: hash, UnregisteredSince: firstSince}},
	}))
	require.NoError(t, store.ApplyPendingDeletes(ctx, second.ID, models.PendingDeleteChange{
		Put: []models.PendingDelete{{RuleID: rule.ID, Hash: hash, UnregisteredSince: secondSince}},
	}))

	firstRows, err := store.ListPendingDeletes(ctx, first.ID)
	require.NoError(t, err)
	require.Len(t, firstRows, 1)
	require.True(t, firstRows[0].UnregisteredSince.Equal(firstSince), "the wait on the second instance leaves the first one's start")
	secondRows, err := store.ListPendingDeletes(ctx, second.ID)
	require.NoError(t, err)
	require.Len(t, secondRows, 1)
	require.True(t, secondRows[0].UnregisteredSince.Equal(secondSince))

	require.NoError(t, store.ApplyPendingDeletes(ctx, first.ID, models.PendingDeleteChange{
		Remove: []models.PendingDelete{{RuleID: rule.ID, Hash: hash}},
	}))
	require.Empty(t, pendingHashes(t, store, first.ID))
	require.Equal(t, map[int][]string{rule.ID: {hash}}, pendingHashes(t, store, second.ID), "removing the wait on one instance keeps the other")

	rules := models.NewAutomationStore(db)
	global, err := rules.Create(ctx, &models.Automation{Owner: models.GlobalRuleOwner(), Name: "Global", Enabled: true, TrackerPattern: "*", Conditions: rule.Conditions})
	require.NoError(t, err)
	change := models.PendingDeleteChange{Put: []models.PendingDelete{{RuleID: global.ID, Hash: hash, UnregisteredSince: firstSince}}}
	require.NoError(t, store.ApplyPendingDeletes(ctx, first.ID, change))
	require.NoError(t, store.ApplyPendingDeletes(ctx, second.ID, change))
	legacy := *global
	withPendingWrites := func(id int, edit func() error) {
		t.Helper()
		start := make(chan struct{})
		results := make(chan error, 8)
		for range cap(results) {
			go func() {
				<-start
				results <- store.ApplyPendingDeletes(ctx, id, change)
			}()
		}
		close(start)
		err := edit()
		for range cap(results) {
			if writeErr := <-results; writeErr != nil && !errors.Is(writeErr, models.ErrPendingDeleteRuleChanged) {
				t.Errorf("concurrent pending delete: %v", writeErr)
			}
		}
		require.NoError(t, err)
	}
	global.InstanceSelection = models.InstanceSelection{Mode: models.SelectOnly, Instances: []models.InstanceReference{{Key: first.SelectionKey}}}
	var saved *models.Automation
	withPendingWrites(second.ID, func() error {
		saved, err = rules.Update(ctx, global)
		return err
	})
	require.Equal(t, global.InstanceSelection, saved.InstanceSelection)
	require.Equal(t, map[int][]string{global.ID: {hash}}, pendingHashes(t, store, first.ID))
	require.Equal(t, map[int][]string{rule.ID: {hash}}, pendingHashes(t, store, second.ID))
	require.ErrorIs(t, store.ApplyPendingDeletes(ctx, second.ID, change), models.ErrPendingDeleteRuleChanged)
	legacy.Name = "Renamed"
	saved, err = rules.Update(ctx, &legacy)
	require.NoError(t, err)
	require.Equal(t, global.InstanceSelection, saved.InstanceSelection)
	change.Put = append(change.Put, models.PendingDelete{RuleID: rule.ID, Hash: hash, UnregisteredSince: firstSince})
	withPendingWrites(first.ID, func() error { return instances.Delete(ctx, first.ID) })
	require.Empty(t, pendingHashes(t, store, first.ID))
	saved, err = rules.Get(ctx, models.GlobalRuleOwner(), global.ID)
	require.NoError(t, err)
	require.Equal(t, []models.InstanceReference{{Key: first.SelectionKey, Name: "first", Missing: true}}, saved.InstanceSelection.Instances)
}

func TestPendingDeleteStoreWritesNoLineWhenTheCommitFails(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "pending-deletes-rollback")
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	instance, err := instances.Create(t.Context(), "first", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	rule := pendingDeleteRule(t, models.NewAutomationStore(db), instance.ID, "a")

	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	err = models.NewPendingDeleteStore(failingCommitDB{DB: db}).ApplyPendingDeletes(ctx, instance.ID, models.PendingDeleteChange{
		Put:        []models.PendingDelete{{RuleID: rule.ID, Hash: "ab", UnregisteredSince: time.Now()}},
		Activities: []models.ActivityWithTorrents{{Activity: &models.AutomationActivity{InstanceID: instance.ID, Action: models.ActivityActionUnregisteredWaitStarted, Outcome: models.ActivityOutcomeSuccess}}},
	})
	require.ErrorContains(t, err, "database is locked")
	store := models.NewPendingDeleteStore(db)
	require.Empty(t, pendingHashes(t, store, instance.ID))
	activities, err := models.NewAutomationActivityStore(db).ListByInstance(ctx, instance.ID, 10)
	require.NoError(t, err)
	require.Empty(t, activities, "the line and the rows commit together")
	require.NoError(t, store.ApplyPendingDeletes(ctx, instance.ID, models.PendingDeleteChange{
		Put: []models.PendingDelete{{RuleID: rule.ID, Hash: "cd", UnregisteredSince: time.Now()}},
	}), "a failed commit frees the writer")
}

func TestSelectionWriteFailuresRollBack(t *testing.T) {
	ctx := t.Context()
	db := testdb.NewMigratedSQLite(t, "selection-failure")
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	first, err := instances.Create(ctx, "first", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	second := createDialectTestInstance(t, db, "second")
	rules := models.NewAutomationStore(db)
	local := pendingDeleteRule(t, rules, first.ID, "local")
	rule, err := rules.Create(ctx, &models.Automation{Owner: models.GlobalRuleOwner(), Name: "Global", Enabled: true, TrackerPattern: "*", Conditions: local.Conditions})
	require.NoError(t, err)
	addPendingDelete(t, db, second, rule.ID)
	_, err = db.ExecContext(ctx, `CREATE TRIGGER refuse_cleanup BEFORE DELETE ON automation_pending_deletes BEGIN SELECT RAISE(ABORT, 'cleanup refused'); END`)
	require.NoError(t, err)
	rule.InstanceSelection = models.InstanceSelection{Mode: models.SelectOnly, Instances: []models.InstanceReference{{Key: first.SelectionKey}}}
	_, err = rules.Update(ctx, rule)
	require.ErrorContains(t, err, "cleanup refused")
	original, err := rules.Get(ctx, rule.Owner, rule.ID)
	require.NoError(t, err)
	require.False(t, original.InstanceSelection.Restricted())
	require.Equal(t, 1, pendingDeletesOf(t, db, rule.ID))
	_, err = db.ExecContext(ctx, "DROP TRIGGER refuse_cleanup")
	require.NoError(t, err)
	_, err = rules.Update(ctx, rule)
	require.NoError(t, err)
	_, err = db.ExecContext(ctx, `CREATE TRIGGER refuse_marker BEFORE UPDATE OF instance_selection ON automations BEGIN SELECT RAISE(ABORT, 'marker refused'); END`)
	require.NoError(t, err)
	require.ErrorContains(t, instances.Delete(ctx, first.ID), "marker refused")
	_, err = instances.Get(ctx, first.ID)
	require.NoError(t, err)
}

func TestReorderAndPendingDeletesLockRulesInTheSameOrderPostgresIntegration(t *testing.T) {
	ctx := t.Context()
	db := testdb.NewMigratedPostgres(t, "reorder-pending")
	id := createDialectTestInstance(t, db, "first")
	rules := models.NewAutomationStore(db)
	first := pendingDeleteRule(t, rules, id, "first")
	second := pendingDeleteRule(t, rules, id, "second")
	reversed := []int{second.ID, first.ID}
	store := models.NewPendingDeleteStore(db)
	change := models.PendingDeleteChange{Put: []models.PendingDelete{
		{RuleID: first.ID, Hash: "a", UnregisteredSince: time.Now().UTC()},
		{RuleID: second.ID, Hash: "a", UnregisteredSince: time.Now().UTC()},
	}}
	raceReorder(t, func() error { return rules.Reorder(ctx, first.Owner, reversed) }, func() error {
		return store.ApplyPendingDeletes(ctx, id, change)
	})
	got, err := rules.List(ctx, first.Owner)
	require.NoError(t, err)
	require.Len(t, got, 2)
	require.Equal(t, []int{second.ID, first.ID}, []int{got[0].ID, got[1].ID})
	require.Equal(t, map[int][]string{first.ID: {"a"}, second.ID: {"a"}}, pendingHashes(t, store, id))
}

func raceReorder(t *testing.T, reorder, write func() error) {
	t.Helper()
	start := make(chan struct{})
	results := make(chan error, 8)
	for i := range cap(results) {
		go func() {
			<-start
			first, second := reorder, write
			if i%2 == 0 {
				first, second = write, reorder
			}
			results <- errors.Join(first(), second())
		}()
	}
	close(start)
	for range cap(results) {
		assert.NoError(t, <-results)
	}
}

func TestStaleGlobalRuleEdits(t *testing.T) {
	checkStaleGlobalRuleEdits(t, testdb.NewMigratedSQLite(t, "stale-selections"))
}

func TestStaleGlobalRuleEditsPostgresIntegration(t *testing.T) {
	checkStaleGlobalRuleEdits(t, testdb.NewMigratedPostgres(t, "stale-selections"))
}

func checkStaleGlobalRuleEdits(t *testing.T, db *database.DB) {
	t.Helper()
	ctx := t.Context()
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	first, err := instances.Create(ctx, "first", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	rules := models.NewAutomationStore(db)
	selected := models.InstanceSelection{Mode: models.SelectOnly, Instances: []models.InstanceReference{{Key: first.SelectionKey, Name: first.Name}}}
	rule, err := rules.Create(ctx, &models.Automation{Owner: models.GlobalRuleOwner(), Name: "Global", TrackerPattern: "*", InstanceSelection: selected, Conditions: &models.ActionConditions{Pause: &models.PauseAction{Enabled: true}}})
	require.NoError(t, err)
	reversed := make([]int, 8)
	reversed[0] = first.ID
	for i := 1; i < len(reversed); i++ {
		reversed[i] = createDialectTestInstance(t, db, fmt.Sprintf("other-%d", i))
	}
	slices.Reverse(reversed)
	raceReorder(t, func() error { return instances.UpdateOrder(ctx, reversed) }, func() error {
		edit := *rule
		conditions := *rule.Conditions
		edit.Conditions = &conditions
		edit.Enabled = true
		_, err := rules.Update(ctx, &edit)
		return err
	})
	got, err := instances.List(ctx)
	require.NoError(t, err)
	require.Len(t, got, len(reversed))
	for i, instance := range got {
		require.Equal(t, reversed[i], instance.ID)
	}
	saved, err := rules.Get(ctx, rule.Owner, rule.ID)
	require.NoError(t, err)
	require.True(t, saved.Enabled)
	require.Equal(t, selected, saved.InstanceSelection)

	stale := *rule
	rule.InstanceSelection = models.InstanceSelection{Mode: models.SelectOnly, Instances: []models.InstanceReference{}}
	_, err = rules.Update(ctx, rule)
	require.NoError(t, err)
	enable := stale
	enable.Enabled = true
	enable.InstanceSelection = models.InstanceSelection{}
	checkRejected := func(edit models.Automation) {
		t.Helper()
		start := make(chan struct{})
		results := make(chan error, 8)
		for range cap(results) {
			candidate := edit
			conditions := *edit.Conditions
			candidate.Conditions = &conditions
			go func() {
				<-start
				_, err := rules.Update(ctx, &candidate)
				results <- err
			}()
		}
		close(start)
		for range cap(results) {
			assert.ErrorIs(t, <-results, models.ErrSelectionChanged)
		}
	}
	checkRejected(enable)
	saved, err = rules.Get(ctx, rule.Owner, rule.ID)
	require.NoError(t, err)
	assert.False(t, saved.Enabled)
	_, err = rules.Update(ctx, &stale)
	require.NoError(t, err)
	require.NoError(t, instances.Delete(ctx, first.ID))
	checkRejected(stale)
	saved, err = rules.Get(ctx, rule.Owner, rule.ID)
	require.NoError(t, err)
	require.True(t, saved.InstanceSelection.Instances[0].Missing)
}
