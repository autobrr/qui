// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package database

import (
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestFreshInstallIsOnlyTheOpenOfAnEmptyDatabase(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "qui.db")
	checkFreshInstall(t, OpenOptions{Engine: string(DialectSQLite), SQLitePath: path, Version: "v1.38.0", Migrations: EmbeddedMigrations()})
}

func TestFreshInstallIsOnlyTheOpenOfAnEmptyDatabasePostgresIntegration(t *testing.T) {
	t.Parallel()
	_, dsn := openPostgresTestSchema(t)
	checkFreshInstall(t, OpenOptions{Engine: string(DialectPostgres), PostgresDSN: dsn, Version: "v1.38.0", Migrations: EmbeddedMigrations()})
}

func checkFreshInstall(t *testing.T, opts OpenOptions) {
	t.Helper()
	open := func() bool {
		t.Helper()
		db, _, err := Open(opts)
		require.NoError(t, err)
		fresh := db.FreshInstall()
		require.NoError(t, db.Close())
		return fresh
	}

	require.True(t, open(), "the first open of an empty database")
	require.False(t, open(), "the next open of the same database")
	require.False(t, open(), "a later open of the same database")
}
