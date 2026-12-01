// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package database

import (
	"io/fs"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

func TestOpenSQLiteWithShorterMigrationSetThenFullSetAppliesTheRest(t *testing.T) {
	t.Parallel()

	full := EmbeddedMigrations()
	files, err := fs.Glob(full.SQLite, "*.sql")
	if err != nil {
		t.Fatalf("list migrations: %v", err)
	}
	const leftOut = 3
	shorter := files[:len(files)-leftOut]
	shorterSet := fstest.MapFS{}
	for _, name := range shorter {
		body, err := fs.ReadFile(full.SQLite, name)
		if err != nil {
			t.Fatalf("read migration %s: %v", name, err)
		}
		shorterSet[name] = &fstest.MapFile{Data: body}
	}

	path := filepath.Join(t.TempDir(), "qui.db")
	open := func(migrations Migrations) []string {
		t.Helper()
		db, err := Open(OpenOptions{Engine: string(DialectSQLite), SQLitePath: path, Migrations: migrations})
		if err != nil {
			t.Fatalf("open database: %v", err)
		}
		defer db.Close()
		return appliedMigrations(t, db)
	}

	if got := open(Migrations{SQLite: shorterSet}); !slices.Equal(got, shorter) {
		t.Fatalf("applied after shorter set = %v, want %v", got, shorter)
	}
	if got := open(full); !slices.Equal(got, files) {
		t.Fatalf("applied after full set = %v, want %v", got, files)
	}
}

func appliedMigrations(t *testing.T, db *DB) []string {
	t.Helper()
	rows, err := db.Conn().QueryContext(t.Context(), "SELECT filename FROM migrations ORDER BY filename")
	if err != nil {
		t.Fatalf("read migrations: %v", err)
	}
	defer rows.Close()
	var names []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			t.Fatalf("scan migration: %v", err)
		}
		names = append(names, name)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate migrations: %v", err)
	}
	return names
}

func TestBuildPostgresDSN(t *testing.T) {
	t.Parallel()

	dsn := buildPostgresDSN(OpenOptions{
		PostgresHost:     "localhost",
		PostgresPort:     5432,
		PostgresUser:     "qui",
		PostgresPassword: "secret",
		PostgresDatabase: "qui",
		PostgresSSLMode:  "disable",
		ConnectTimeout:   15 * time.Second,
	})

	if !strings.HasPrefix(dsn, "postgres://qui:secret@localhost:5432/qui?") {
		t.Fatalf("unexpected DSN prefix: %s", dsn)
	}
	if !strings.Contains(dsn, "sslmode=disable") {
		t.Fatalf("expected sslmode in DSN: %s", dsn)
	}
	if !strings.Contains(dsn, "connect_timeout=15") {
		t.Fatalf("expected connect_timeout in DSN: %s", dsn)
	}
}

func TestBuildPostgresDSNRequiresHostUserDB(t *testing.T) {
	t.Parallel()

	tests := []OpenOptions{
		{PostgresUser: "u", PostgresDatabase: "d"},
		{PostgresHost: "h", PostgresDatabase: "d"},
		{PostgresHost: "h", PostgresUser: "u"},
	}

	for i, tc := range tests {
		if dsn := buildPostgresDSN(tc); dsn != "" {
			t.Fatalf("case %d: expected empty DSN, got %q", i, dsn)
		}
	}
}
