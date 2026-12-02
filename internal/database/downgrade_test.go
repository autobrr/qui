// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package database

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
	"github.com/stretchr/testify/require"
)

func openSQLiteForDowngrade(path, version string, migrations Migrations) error {
	db, _, err := Open(OpenOptions{Engine: string(DialectSQLite), SQLitePath: path, Version: version, Migrations: migrations})
	if err != nil {
		return err
	}
	return db.Close()
}

func databaseRows(t *testing.T, path string) []string {
	t.Helper()
	migrations := querySQLiteFile(t, path, "SELECT filename || '|' || applied_at FROM migrations ORDER BY id")
	record := querySQLiteFile(t, path, "SELECT last_opened || '|' || COALESCE(last_stable, '') FROM database_version")
	return append(migrations, record...)
}

func TestAnOlderBuildRefusesADatabaseThatANewerBuildMigratedAndNamesTheCopy(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "qui.db")
	require.NoError(t, openSQLiteForDowngrade(path, "v1.38.0-nightly.20261201", copyTestMigrations(t)))
	require.NoError(t, openSQLiteForDowngrade(path, "v1.38.0-nightly.20261202", copyTestMigrations(t, "a")))
	require.Equal(t, []string{"qui-v1.38.0-nightly.20261201.db"}, dataFolderFiles(t, dir))
	before := databaseRows(t, path)

	err := openSQLiteForDowngrade(path, "v1.38.0-nightly.20261201", copyTestMigrations(t))

	require.Error(t, err)
	require.ErrorContains(t, err, "qui v1.38.0-nightly.20261202 migrated this database")
	require.ErrorContains(t, err, "900_copy_test_a.sql")
	require.ErrorContains(t, err, "restore the copy "+filepath.Join(dir, "qui-v1.38.0-nightly.20261201.db"))
	require.Equal(t, before, databaseRows(t, path))
	require.Equal(t, []string{"qui-v1.38.0-nightly.20261201.db"}, dataFolderFiles(t, dir))
}

func TestTheRefusalNamesTheCopyThatTheRunningBuildCanOpen(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name  string
		files []string
		want  string
	}{
		{
			name:  "the copy of the running version",
			files: []string{"qui-v1.37.0.db", "qui-v1.38.0-nightly.20261201.db", "qui-v1.38.0-nightly.20261203.db", "qui-2026-11-01.db"},
			want:  "restore the copy qui-v1.38.0-nightly.20261201.db",
		},
		{
			name:  "the highest version not newer than the running version",
			files: []string{"qui-v1.37.0.db", "qui-v1.38.0-nightly.20261130.db", "qui-v1.38.0-nightly.20261203.db", "qui-2026-11-01.db"},
			want:  "restore the copy qui-v1.38.0-nightly.20261130.db",
		},
		{
			name:  "the newest date-named copy",
			files: []string{"qui-v1.38.0-nightly.20261203.db", "qui-2026-10-01.db", "qui-2026-11-01.db", "qui-unversioned-2026-11-20.db"},
			want:  "restore the copy qui-2026-11-01.db",
		},
		{
			name:  "no copy",
			files: []string{"qui-v1.38.0-nightly.20261203.db", "qui-unversioned-2026-11-20.db"},
			want:  "qui keeps no copy of the database that this version can open, or start qui v1.38.0-nightly.20261202 or newer again",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			dir := t.TempDir()
			path := filepath.Join(dir, "qui.db")
			require.NoError(t, openSQLiteForDowngrade(path, "v1.38.0-nightly.20261202", copyTestMigrations(t, "a")))
			for _, name := range tt.files {
				require.NoError(t, os.WriteFile(filepath.Join(dir, name), nil, 0o600))
			}

			err := openSQLiteForDowngrade(path, "v1.38.0-nightly.20261201", copyTestMigrations(t))

			require.Error(t, err)
			require.Contains(t, strings.ReplaceAll(err.Error(), dir+string(filepath.Separator), ""), tt.want)
		})
	}
}

func TestAnUnknownMigrationStartsWithAWarningWhenTheRecordIsNotNewer(t *testing.T) {
	tests := []struct {
		name  string
		newer string
		older string
	}{
		{name: "no record", newer: "", older: "v1.38.0"},
		{name: "unparseable record", newer: "develop", older: "v1.38.0"},
		{name: "older record", newer: "v1.37.0", older: "v1.38.0"},
		{name: "unparseable running version", newer: "v1.39.0", older: "pr-123"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dir := t.TempDir()
			path := filepath.Join(dir, "qui.db")
			require.NoError(t, openSQLiteForDowngrade(path, tt.newer, copyTestMigrations(t, "reverted")))

			var out bytes.Buffer
			previous := log.Logger
			log.Logger = zerolog.New(&out)
			t.Cleanup(func() { log.Logger = previous })

			require.NoError(t, openSQLiteForDowngrade(path, tt.older, copyTestMigrations(t)))

			require.Contains(t, out.String(), `{"level":"warn","migrations":["900_copy_test_reverted.sql"],"message":"The database holds migrations that this qui does not know, for example from a test build of a change that was reverted. qui starts anyway"}`)
		})
	}
}

func TestANewerRecordWithNoUnknownMigrationStarts(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "qui.db")
	require.NoError(t, openSQLiteForDowngrade(path, "v1.39.0-nightly.20261201", copyTestMigrations(t)))

	require.NoError(t, openSQLiteForDowngrade(path, "v1.38.0", copyTestMigrations(t)))
}

func TestAnOldNameFromTheRenameTablesOpensWithNoRefusal(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "qui.db")
	require.NoError(t, openSQLiteForDowngrade(path, "v1.39.0", copyTestMigrations(t)))
	execSQLiteFile(t, path, "UPDATE migrations SET filename = '091_drop_unused_timestamp_indexes.sql' WHERE filename = '093_drop_unused_timestamp_indexes.sql'")

	require.NoError(t, openSQLiteForDowngrade(path, "v1.38.0", copyTestMigrations(t)))
}

func TestAnOlderBuildRefusesADatabaseThatANewerBuildMigratedPostgresIntegration(t *testing.T) {
	t.Parallel()
	ctx, dsn := openPostgresTestSchema(t)
	open := func(version string, extra ...string) error {
		t.Helper()
		set := migrationSetWithExtras(t, EmbeddedMigrations().Postgres, extra...)
		db, copied, err := Open(OpenOptions{Engine: string(DialectPostgres), PostgresDSN: dsn, Version: version, Migrations: Migrations{Postgres: set}})
		require.Zero(t, copied)
		if err != nil {
			return err
		}
		return db.Close()
	}
	rows := func() []string {
		t.Helper()
		pool, err := pgxpool.New(ctx, dsn)
		require.NoError(t, err)
		defer pool.Close()
		result, err := pool.Query(ctx, "SELECT filename || '|' || applied_at::text FROM migrations UNION ALL SELECT last_opened || '|' || COALESCE(last_stable, '') FROM database_version ORDER BY 1")
		require.NoError(t, err)
		values, err := pgx.CollectRows(result, pgx.RowTo[string])
		require.NoError(t, err)
		return values
	}
	require.NoError(t, open("v1.38.0"))
	require.NoError(t, open("v1.39.0-nightly.20261201", "a"))
	before := rows()
	require.Contains(t, before, "1.39.0-nightly.20261201|")

	err := open("v1.38.0")

	require.Error(t, err)
	require.ErrorContains(t, err, "qui v1.39.0-nightly.20261201 migrated this database")
	require.ErrorContains(t, err, "900_copy_test_a.sql")
	require.ErrorContains(t, err, "restore the pg_dump backup that you took before the update")
	require.Equal(t, before, rows())
}
