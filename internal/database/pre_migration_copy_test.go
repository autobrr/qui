// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package database

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"syscall"
	"testing"
	"testing/fstest"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
)

const versionRecordMigration = "139_add_database_version.sql"

func copyTestMigrations(t *testing.T, extra ...string) Migrations {
	t.Helper()
	return Migrations{SQLite: migrationSetWithExtras(t, EmbeddedMigrations().SQLite, extra...)}
}

func preFeatureMigrations(t *testing.T) Migrations {
	t.Helper()
	set := migrationSetWithExtras(t, EmbeddedMigrations().SQLite)
	delete(set, versionRecordMigration)
	return Migrations{SQLite: set}
}

func migrationSetWithExtras(t *testing.T, full fs.FS, extra ...string) fstest.MapFS {
	t.Helper()
	files, err := fs.Glob(full, "*.sql")
	require.NoError(t, err)
	require.Contains(t, files, versionRecordMigration)
	set := fstest.MapFS{}
	for _, name := range files {
		body, err := fs.ReadFile(full, name)
		require.NoError(t, err)
		set[name] = &fstest.MapFile{Data: body}
	}
	for _, name := range extra {
		set["900_copy_test_"+name+".sql"] = &fstest.MapFile{Data: []byte("CREATE TABLE copy_test_" + name + " (id INTEGER);")}
	}
	return set
}

func openForCopy(t *testing.T, path, version string, migrations Migrations) PreMigrationCopy {
	t.Helper()
	db, copied, err := Open(OpenOptions{Engine: string(DialectSQLite), SQLitePath: path, Version: version, Migrations: migrations})
	require.NoError(t, err)
	require.NoError(t, db.Close())
	return copied
}

func dataFolderFiles(t *testing.T, dir string) []string {
	t.Helper()
	entries, err := os.ReadDir(dir)
	require.NoError(t, err)
	var names []string
	for _, entry := range entries {
		name := entry.Name()
		if name == "qui.db" || strings.HasPrefix(name, "qui.db-") {
			continue
		}
		names = append(names, name)
	}
	return names
}

func querySQLiteFile(t *testing.T, path, query string) []string {
	t.Helper()
	conn, err := sql.Open("sqlite", "file:"+path+"?mode=ro")
	require.NoError(t, err)
	defer conn.Close()
	rows, err := conn.QueryContext(t.Context(), query)
	require.NoError(t, err)
	defer rows.Close()
	var values []string
	for rows.Next() {
		var value sql.NullString
		require.NoError(t, rows.Scan(&value))
		values = append(values, value.String)
	}
	require.NoError(t, rows.Err())
	return values
}

func execSQLiteFile(t *testing.T, path, query string) {
	t.Helper()
	conn, err := sql.Open("sqlite", path)
	require.NoError(t, err)
	defer conn.Close()
	_, err = conn.ExecContext(t.Context(), query)
	require.NoError(t, err)
}

func recordOf(t *testing.T, path string) []string {
	t.Helper()
	opened := querySQLiteFile(t, path, "SELECT last_opened FROM database_version")
	stable := querySQLiteFile(t, path, "SELECT last_stable FROM database_version")
	return append(opened, stable...)
}

func requireDateCopyName(t *testing.T, before time.Time, got, prefix string) {
	t.Helper()
	after := time.Now().UTC()
	require.Contains(t, []string{
		prefix + before.UTC().Format(time.DateOnly) + ".db",
		prefix + after.Format(time.DateOnly) + ".db",
	}, got)
}

func TestPreMigrationCopyHoldsTheOldSchemaAndTheOldMigrationNames(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "qui.db")

	require.Zero(t, openForCopy(t, path, "v1.38.0", copyTestMigrations(t)))
	execSQLiteFile(t, path, "UPDATE migrations SET filename = '091_drop_unused_timestamp_indexes.sql' WHERE filename = '093_drop_unused_timestamp_indexes.sql'")

	copied := openForCopy(t, path, "v1.39.0-nightly.20261201", copyTestMigrations(t, "a"))

	require.NoError(t, copied.Err)
	require.Equal(t, filepath.Join(dir, "qui-v1.38.0.db"), copied.Path)
	require.Positive(t, copied.Bytes)
	require.Equal(t, []string{"qui-v1.38.0.db"}, dataFolderFiles(t, dir))

	copyMigrations := querySQLiteFile(t, copied.Path, "SELECT filename FROM migrations")
	require.Contains(t, copyMigrations, "091_drop_unused_timestamp_indexes.sql")
	require.NotContains(t, copyMigrations, "093_drop_unused_timestamp_indexes.sql")
	require.NotContains(t, copyMigrations, "900_copy_test_a.sql")
	require.Empty(t, querySQLiteFile(t, copied.Path, "SELECT name FROM sqlite_master WHERE name = 'copy_test_a'"))
	require.Equal(t, []string{"1.38.0", "1.38.0"}, recordOf(t, copied.Path))

	liveMigrations := querySQLiteFile(t, path, "SELECT filename FROM migrations")
	require.Contains(t, liveMigrations, "093_drop_unused_timestamp_indexes.sql")
	require.Contains(t, liveMigrations, "900_copy_test_a.sql")
	require.Equal(t, []string{"1.39.0-nightly.20261201", ""}, recordOf(t, path))
}

func TestARenameAloneSavesACopy(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "qui.db")

	openForCopy(t, path, "v1.38.0", copyTestMigrations(t))
	execSQLiteFile(t, path, "UPDATE migrations SET filename = '091_drop_unused_timestamp_indexes.sql' WHERE filename = '093_drop_unused_timestamp_indexes.sql'")

	copied := openForCopy(t, path, "v1.38.0", copyTestMigrations(t))

	require.NoError(t, copied.Err)
	require.Equal(t, []string{"qui-v1.38.0.db"}, dataFolderFiles(t, dir))
}

func TestAStartWithNothingToMigrateSavesNoCopyAndWritesTheRecord(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "qui.db")

	require.Zero(t, openForCopy(t, path, "v1.38.0", copyTestMigrations(t)))
	require.Empty(t, dataFolderFiles(t, dir))
	require.Equal(t, []string{"1.38.0", "1.38.0"}, recordOf(t, path))

	require.Zero(t, openForCopy(t, path, "v1.39.0-nightly.20261201", copyTestMigrations(t)))
	require.Empty(t, dataFolderFiles(t, dir))
	require.Equal(t, []string{"1.39.0-nightly.20261201", "1.38.0"}, recordOf(t, path))

	require.Zero(t, openForCopy(t, path, "", copyTestMigrations(t)))
	require.Equal(t, []string{"1.39.0-nightly.20261201", "1.38.0"}, recordOf(t, path))
}

func TestADatabaseWithNoRecordGetsADateNamedCopy(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "qui.db")
	openForCopy(t, path, "", preFeatureMigrations(t))

	before := time.Now()
	copied := openForCopy(t, path, "v1.38.0-nightly.20261201", copyTestMigrations(t))

	require.NoError(t, copied.Err)
	files := dataFolderFiles(t, dir)
	require.Len(t, files, 1)
	requireDateCopyName(t, before, files[0], "qui-")
	require.Equal(t, filepath.Join(dir, files[0]), copied.Path)
}

func TestAVersionWithOrWithoutTheLeadingVGivesTheSameRecordAndCopyName(t *testing.T) {
	t.Parallel()
	for _, version := range []string{"v1.37.0", "1.37.0"} {
		dir := t.TempDir()
		path := filepath.Join(dir, "qui.db")

		openForCopy(t, path, version, copyTestMigrations(t))
		require.Equal(t, []string{"1.37.0", "1.37.0"}, recordOf(t, path), version)

		openForCopy(t, path, "v1.38.0-nightly.20261201", copyTestMigrations(t, "a"))
		require.Equal(t, []string{"qui-v1.37.0.db"}, dataFolderFiles(t, dir), version)
	}
}

func TestNightliesKeepTheStableCopyAndTheNewestNightlyCopy(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "qui.db")

	openForCopy(t, path, "v1.38.0", copyTestMigrations(t))
	openForCopy(t, path, "v1.39.0-nightly.20261201", copyTestMigrations(t))
	require.Empty(t, dataFolderFiles(t, dir))

	openForCopy(t, path, "v1.39.0-nightly.20261202", copyTestMigrations(t, "a"))
	require.Equal(t, []string{"qui-v1.38.0.db"}, dataFolderFiles(t, dir))

	openForCopy(t, path, "v1.39.0-nightly.20261203", copyTestMigrations(t, "a", "b"))
	require.Equal(t, []string{"qui-v1.38.0.db", "qui-v1.39.0-nightly.20261202.db"}, dataFolderFiles(t, dir))

	openForCopy(t, path, "v1.39.0-nightly.20261204", copyTestMigrations(t, "a", "b", "c"))
	require.Equal(t, []string{"qui-v1.38.0.db", "qui-v1.39.0-nightly.20261203.db"}, dataFolderFiles(t, dir))
}

func TestADevelopBuildGetsAnUnversionedCopyThatKeepsTheDateNamedCopy(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "qui.db")
	openForCopy(t, path, "", preFeatureMigrations(t))

	before := time.Now()
	openForCopy(t, path, "develop", copyTestMigrations(t))
	files := dataFolderFiles(t, dir)
	require.Len(t, files, 1)
	requireDateCopyName(t, before, files[0], "qui-")
	dated := files[0]

	openForCopy(t, path, "develop", copyTestMigrations(t, "a"))
	openForCopy(t, path, "develop", copyTestMigrations(t, "a", "b"))

	files = dataFolderFiles(t, dir)
	require.Len(t, files, 2)
	require.Equal(t, dated, files[0])
	requireDateCopyName(t, before, files[1], "qui-unversioned-")
}

func TestACopyReplacesAFileWithItsName(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "qui.db")
	openForCopy(t, path, "v1.38.0", copyTestMigrations(t))
	stale := filepath.Join(dir, "qui-v1.38.0.db")
	require.NoError(t, os.WriteFile(stale, []byte("not a database"), 0o600))

	copied := openForCopy(t, path, "v1.39.0-nightly.20261201", copyTestMigrations(t, "a"))

	require.NoError(t, copied.Err)
	require.Equal(t, stale, copied.Path)
	require.Contains(t, querySQLiteFile(t, stale, "SELECT filename FROM migrations"), versionRecordMigration)
}

func TestAFailedCopyStillMigratesAndLeavesNoTemporaryFile(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "qui.db")
	openForCopy(t, path, "v1.38.0", copyTestMigrations(t))
	require.NoError(t, os.Mkdir(filepath.Join(dir, "qui-v1.38.0.db"), 0o750))
	older := filepath.Join(dir, "qui-v1.37.0-nightly.20261101.db")
	require.NoError(t, os.WriteFile(older, []byte("older copy"), 0o600))

	copied := openForCopy(t, path, "v1.39.0-nightly.20261201", copyTestMigrations(t, "a"))

	require.Error(t, copied.Err)
	require.Equal(t, filepath.Join(dir, "qui-v1.38.0.db"), copied.Path)
	require.Contains(t, querySQLiteFile(t, path, "SELECT filename FROM migrations"), "900_copy_test_a.sql")
	require.Equal(t, []string{"qui-v1.37.0-nightly.20261101.db", "qui-v1.38.0.db"}, dataFolderFiles(t, dir))
}

func TestOpenDeletesTemporaryCopiesOlderThanOneDay(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "qui.db")
	openForCopy(t, path, "v1.38.0", copyTestMigrations(t))

	stale := []string{".qui-pre-migration-1.tmp", ".qui-pre-migration-1.tmp-journal"}
	fresh := []string{".qui-pre-migration-2.tmp", ".qui-pre-migration-2.tmp-journal"}
	old := time.Now().Add(-25 * time.Hour)
	for _, name := range slices.Concat(stale, fresh) {
		p := filepath.Join(dir, name)
		require.NoError(t, os.WriteFile(p, nil, 0o600))
		if slices.Contains(stale, name) {
			require.NoError(t, os.Chtimes(p, old, old))
		}
	}

	openForCopy(t, path, "v1.38.0", copyTestMigrations(t))

	require.Equal(t, fresh, dataFolderFiles(t, dir))
}

func FuzzPlannedRenamesMatchTheRenamesThatRun(f *testing.F) {
	engines := [][]migrationFilenameRename{sqliteMigrationFilenameRenames, postgresMigrationFilenameRenames}
	names := make([][]string, len(engines))
	for i, engine := range engines {
		for _, r := range slices.Concat(sharedMigrationFilenameRenames, engine) {
			names[i] = append(names[i], r.from, r.to)
		}
		slices.Sort(names[i])
		names[i] = slices.Compact(names[i])
		require.LessOrEqual(f, len(names[i]), 64)
	}

	for _, seed := range []uint64{0, ^uint64(0), 0x5555555555555555, 0xaaaaaaaaaaaaaaaa, 0x0f0f0f0f0f0f0f0f} {
		f.Add(seed, false)
		f.Add(seed, true)
	}
	f.Fuzz(func(t *testing.T, mask uint64, postgres bool) {
		engine, files := engines[0], names[0]
		if postgres {
			engine, files = engines[1], names[1]
		}
		applied := map[string]struct{}{}
		for i, name := range files {
			if mask&(1<<i) != 0 {
				applied[name] = struct{}{}
			}
		}
		db, conn := newMigrationRenameTestDB(t, DialectSQLite)
		for name := range applied {
			_, err := conn.ExecContext(t.Context(), "INSERT INTO migrations (filename) VALUES (?)", name)
			require.NoError(t, err)
		}
		require.NoError(t, db.normalizeMigrationFilenamesWithExecer(t.Context(), conn, sharedMigrationFilenameRenames, engine))
		after, err := readAppliedMigrations(t.Context(), conn)
		require.NoError(t, err)

		var wantPending []string
		for _, name := range files {
			if _, ok := after[name]; !ok {
				wantPending = append(wantPending, name)
			}
		}
		plan := planMigrations(applied, files, sharedMigrationFilenameRenames, engine)
		require.Equal(t, wantPending, plan.pending)
	})
}

func TestAFailedMigrationKeepsTheOldMigrationNames(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "qui.db")
	openForCopy(t, path, "v1.38.0", copyTestMigrations(t))
	execSQLiteFile(t, path, "UPDATE migrations SET filename = '091_drop_unused_timestamp_indexes.sql' WHERE filename = '093_drop_unused_timestamp_indexes.sql'")
	set := migrationSetWithExtras(t, EmbeddedMigrations().SQLite)
	set["900_copy_test_broken.sql"] = &fstest.MapFile{Data: []byte("INSERT INTO no_such_table VALUES (1);")}

	db, copied, err := Open(OpenOptions{Engine: string(DialectSQLite), SQLitePath: path, Version: "v1.39.0-nightly.20261201", Migrations: Migrations{SQLite: set}})
	require.Error(t, err)
	require.Nil(t, db)
	require.NoError(t, copied.Err)

	live := querySQLiteFile(t, path, "SELECT filename FROM migrations")
	require.Contains(t, live, "091_drop_unused_timestamp_indexes.sql")
	require.NotContains(t, live, "093_drop_unused_timestamp_indexes.sql")
}

func TestOlderCopiesGoAndFilesWithACopyLikeNameStay(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	written := "qui-unversioned-2026-12-01.db"
	files := []string{
		written,
		"qui-unversioned-2026-11-01.db",
		"qui-unversioned-notadate.db",
		"qui-2026-10-01.db",
		"qui-2026-11-01.db",
		"qui-notadate.db",
	}
	for _, name := range files {
		require.NoError(t, os.WriteFile(filepath.Join(dir, name), nil, 0o600))
	}

	removeOtherCopies(dir, written)

	require.Equal(t, []string{"qui-2026-11-01.db", "qui-notadate.db", "qui-unversioned-2026-12-01.db", "qui-unversioned-notadate.db"}, dataFolderFiles(t, dir))
}

func TestATemporaryCopyIsStaleFromExactlyOneDay(t *testing.T) {
	t.Parallel()
	modified := time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC)
	tests := []struct {
		name string
		now  time.Time
		want []string
	}{
		{name: "just under one day", now: modified.Add(staleTempCopyAge - time.Nanosecond), want: []string{".qui-pre-migration-1.tmp"}},
		{name: "exactly one day", now: modified.Add(staleTempCopyAge)},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			dir := t.TempDir()
			p := filepath.Join(dir, ".qui-pre-migration-1.tmp")
			require.NoError(t, os.WriteFile(p, nil, 0o600))
			require.NoError(t, os.Chtimes(p, modified, modified))

			removeStaleTempCopies(dir, tt.now)

			require.Equal(t, tt.want, dataFolderFiles(t, dir))
		})
	}
}

func diskSpaceByFolder(t *testing.T, free map[string]int64) func(context.Context, string) (*fsops.StatfsResult, error) {
	t.Helper()
	return func(_ context.Context, dir string) (*fsops.StatfsResult, error) {
		bytes, ok := free[dir]
		if !ok {
			return nil, fmt.Errorf("no free space set for %s", dir)
		}
		return &fsops.StatfsResult{BytesAvailable: bytes, BytesTotal: 1_000_000_000_000}, nil
	}
}

func TestPreMigrationCopySpaceFitsWhenTheCopyLeavesTheLowDiskLimitFree(t *testing.T) {
	t.Parallel()
	const limit = 1_000_000_000
	tests := []struct {
		name  string
		extra int64
		want  bool
	}{
		{name: "the copy leaves the limit free", extra: limit, want: true},
		{name: "free space above the file size, but the copy eats into the limit", extra: limit - 1, want: false},
		{name: "free space below the file size", extra: -1, want: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			dir := t.TempDir()
			db, err := New(filepath.Join(dir, "qui.db"), "")
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			size, err := fileSize(db.SQLitePath())
			require.NoError(t, err)
			db.statfs = diskSpaceByFolder(t, map[string]int64{dir: size + tt.extra})

			space, err := db.PreMigrationCopySpace(t.Context())

			require.NoError(t, err)
			require.Equal(t, tt.want, space.Fits)
			copied := db.takePreMigrationCopy(t.Context(), "qui-v1.38.0.db")
			if tt.want {
				require.NoError(t, copied.Err)
			} else {
				require.ErrorContains(t, copied.Err, "too few for a copy")
			}
		})
	}
}

func TestPreMigrationCopySpaceReadsTheFolderOfTheLinkWhereTheCopyGoes(t *testing.T) {
	t.Parallel()
	const tight, plenty = 7, 1_000_000_000_000
	tests := []struct {
		name       string
		linkFree   int64
		targetFree int64
		want       bool
	}{
		{name: "room beside the link, none beside the target", linkFree: plenty, targetFree: tight, want: true},
		{name: "room beside the target, none beside the link", linkFree: tight, targetFree: plenty, want: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			root := t.TempDir()
			targetDir := filepath.Join(root, "target")
			linkDir := filepath.Join(root, "link")
			require.NoError(t, os.Mkdir(targetDir, 0o750))
			require.NoError(t, os.Mkdir(linkDir, 0o750))
			db, err := New(filepath.Join(targetDir, "qui.db"), "")
			require.NoError(t, err)
			require.NoError(t, db.Close())
			linkPath := filepath.Join(linkDir, "qui.db")
			err = os.Symlink(filepath.Join(targetDir, "qui.db"), linkPath)
			if runtime.GOOS == "windows" && errors.Is(err, syscall.Errno(1314)) {
				t.Skipf("symlink creation needs Developer Mode or SeCreateSymbolicLinkPrivilege: %v", err)
			}
			require.NoError(t, err)
			db, err = New(linkPath, "")
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			resolvedTarget, err := db.SQLiteFileDir()
			require.NoError(t, err)
			db.statfs = diskSpaceByFolder(t, map[string]int64{linkDir: tt.linkFree, resolvedTarget: tt.targetFree})

			space, err := db.PreMigrationCopySpace(t.Context())

			require.NoError(t, err)
			require.Equal(t, PreMigrationCopySpace{Fits: tt.want, FreeBytes: tt.linkFree}, space)
			copied := db.takePreMigrationCopy(t.Context(), "qui-v1.38.0.db")
			require.Equal(t, filepath.Join(linkDir, "qui-v1.38.0.db"), copied.Path)
			require.Equal(t, tt.want, copied.Err == nil)
		})
	}
}
