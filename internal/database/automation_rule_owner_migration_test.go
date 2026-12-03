// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package database

import (
	"context"
	"io/fs"
	"path/filepath"
	"testing"
	"testing/fstest"

	"github.com/stretchr/testify/require"
)

const ruleOwnerMigration = "142_allow_global_automation_rules.sql"

func TestAutomationRuleOwnerMigrationKeepsRulesAndTheirRowsSQLite(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "qui.db")
	checkAutomationRuleOwnerMigration(t.Context(), t, func(set fs.FS) *DB {
		db, _, err := Open(OpenOptions{Engine: string(DialectSQLite), SQLitePath: path, Migrations: Migrations{SQLite: set}})
		require.NoError(t, err)
		return db
	}, EmbeddedMigrations().SQLite)
}

func TestAutomationRuleOwnerMigrationKeepsRulesAndTheirRowsPostgresIntegration(t *testing.T) {
	t.Parallel()

	ctx, dsn := openPostgresTestSchema(t)
	checkAutomationRuleOwnerMigration(ctx, t, func(set fs.FS) *DB {
		db, _, err := Open(OpenOptions{Engine: string(DialectPostgres), PostgresDSN: dsn, Migrations: Migrations{Postgres: set}})
		require.NoError(t, err)
		return db
	}, EmbeddedMigrations().Postgres)
}

func checkAutomationRuleOwnerMigration(ctx context.Context, t *testing.T, open func(fs.FS) *DB, full fs.FS) {
	t.Helper()

	before := fstest.MapFS{}
	files, err := fs.Glob(full, "*.sql")
	require.NoError(t, err)
	require.Contains(t, files, ruleOwnerMigration)
	for _, name := range files {
		if name >= ruleOwnerMigration {
			continue
		}
		body, err := fs.ReadFile(full, name)
		require.NoError(t, err)
		before[name] = &fstest.MapFile{Data: body}
	}

	db := open(before)
	exec := func(db *DB, query string, args ...any) {
		t.Helper()
		_, err := db.ExecContext(ctx, query, args...)
		require.NoError(t, err)
	}
	exec(db, `INSERT INTO string_pool (id, value) VALUES (9001, 'rule-owner-main'), (9002, 'rule-owner-second')`)
	exec(db, `INSERT INTO instances (id, name_id, host_id, username_id, password_encrypted) VALUES (1, 9001, 9001, 9001, 'x'), (2, 9002, 9002, 9002, 'x')`)
	addRule := func(instanceID int, name string, enabled, sortOrder, dryRun, notify int) int {
		t.Helper()
		var id int
		require.NoError(t, db.QueryRowContext(ctx, `INSERT INTO automations (instance_id, name, tracker_pattern, conditions, enabled, sort_order, dry_run, notify)
			VALUES (?, ?, '*', '{"schemaVersion":"1"}', ?, ?, ?, ?) RETURNING id`, instanceID, name, enabled, sortOrder, dryRun, notify).Scan(&id))
		return id
	}
	deleteRule := addRule(1, "Delete unregistered", 1, 1, 0, 1)
	speedRule := addRule(2, "Limit speed", 0, 2, 1, 0)
	removedRule := addRule(1, "Removed later", 1, 3, 0, 1)
	exec(db, `DELETE FROM automations WHERE id = ?`, removedRule)
	exec(db, `INSERT INTO automation_pending_deletes (instance_id, rule_id, torrent_hash, unregistered_since)
		VALUES (1, ?, 'aa', '2026-11-20 09:00:00'), (2, ?, 'bb', '2026-11-20 10:00:00')`, deleteRule, speedRule)
	exec(db, `INSERT INTO automation_activity (instance_id, hash, action, rule_id, rule_name, outcome)
		VALUES (1, 'aa', 'deleted_unregistered', ?, 'Delete unregistered', 'success')`, removedRule)
	require.NoError(t, db.Close())

	db = open(full)
	t.Cleanup(func() { require.NoError(t, db.Close()) })

	type rule struct {
		id         int
		instanceID int
		name       string
		enabled    int
		dryRun     int
		sortOrder  int
	}
	rows, err := db.QueryContext(ctx, `SELECT id, instance_id, name, enabled, dry_run, sort_order FROM automations ORDER BY id`)
	require.NoError(t, err)
	var rules []rule
	for rows.Next() {
		var r rule
		require.NoError(t, rows.Scan(&r.id, &r.instanceID, &r.name, &r.enabled, &r.dryRun, &r.sortOrder))
		rules = append(rules, r)
	}
	require.NoError(t, rows.Err())
	require.NoError(t, rows.Close())
	require.Equal(t, []rule{
		{id: deleteRule, instanceID: 1, name: "Delete unregistered", enabled: 1, dryRun: 0, sortOrder: 1},
		{id: speedRule, instanceID: 2, name: "Limit speed", enabled: 0, dryRun: 1, sortOrder: 2},
	}, rules, "each rule keeps its instance")

	countOf := func(query string, args ...any) int {
		t.Helper()
		var n int
		require.NoError(t, db.QueryRowContext(ctx, query, args...).Scan(&n))
		return n
	}
	require.Equal(t, 2, countOf(`SELECT COUNT(*) FROM automation_pending_deletes`), "pending deletes survive the rebuild")
	require.Equal(t, 1, countOf(`SELECT COUNT(*) FROM automation_activity WHERE rule_id = ?`, removedRule), "activity survives the rebuild")

	var newID int
	require.NoError(t, db.QueryRowContext(ctx, `INSERT INTO automations (instance_id, name, tracker_pattern, conditions)
		VALUES (NULL, 'Global rule', '*', '{"schemaVersion":"1"}') RETURNING id`).Scan(&newID))
	require.Greater(t, newID, removedRule, "a new rule never takes the id of a deleted rule that activity still names")

	exec(db, `INSERT INTO automation_pending_deletes (instance_id, rule_id, torrent_hash, unregistered_since)
		VALUES (2, ?, 'aa', '2026-11-21 09:00:00')`, deleteRule)
	require.Equal(t, 2, countOf(`SELECT COUNT(*) FROM automation_pending_deletes WHERE rule_id = ? AND torrent_hash = 'aa'`, deleteRule),
		"one rule keeps a wait for one torrent on each instance")

	_, err = db.ExecContext(ctx, `INSERT INTO automation_pending_deletes (instance_id, rule_id, torrent_hash, unregistered_since)
		VALUES (1, ?, 'cc', '2026-11-21 09:00:00')`, removedRule)
	require.Error(t, err, "a pending delete still needs its rule")

	exec(db, `DELETE FROM automations WHERE id = ?`, deleteRule)
	require.Zero(t, countOf(`SELECT COUNT(*) FROM automation_pending_deletes WHERE rule_id = ?`, deleteRule), "deleting a rule still deletes its waits")
	exec(db, `DELETE FROM instances WHERE id = 2`)
	require.Zero(t, countOf(`SELECT COUNT(*) FROM automations WHERE instance_id = 2`), "deleting an instance still deletes its rules")
	require.Equal(t, 1, countOf(`SELECT COUNT(*) FROM automations WHERE instance_id IS NULL`), "deleting an instance keeps Global rules")
}
