// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package database

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"path/filepath"
	"sort"
	"strings"

	"github.com/Masterminds/semver/v3"

	"github.com/autobrr/qui/internal/buildinfo"
)

type versionRecord struct {
	found      bool
	lastOpened string
	lastStable string
}

type migrationPlan struct {
	pending []string
	renames bool
}

func (p migrationPlan) changesDatabase() bool {
	return p.renames || len(p.pending) > 0
}

type rowsQuerier interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
}

func canonicalVersion(raw string) string {
	raw = strings.TrimSpace(raw)
	v, err := semver.NewVersion(raw)
	if err != nil {
		return raw
	}
	return v.String()
}

func migrationFiles(migrations fs.FS) ([]string, error) {
	entries, err := fs.ReadDir(migrations, ".")
	if err != nil {
		return nil, err
	}
	var files []string
	for _, entry := range entries {
		if !entry.IsDir() && filepath.Ext(entry.Name()) == ".sql" {
			files = append(files, entry.Name())
		}
	}
	sort.Strings(files)
	return files, nil
}

func readAppliedMigrations(ctx context.Context, q rowsQuerier) (map[string]struct{}, error) {
	rows, err := q.QueryContext(ctx, "SELECT filename FROM migrations")
	if err != nil {
		return nil, fmt.Errorf("read applied migrations: %w", err)
	}
	defer rows.Close()
	applied := make(map[string]struct{})
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, fmt.Errorf("scan applied migration: %w", err)
		}
		applied[name] = struct{}{}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate applied migrations: %w", err)
	}
	return applied, nil
}

func planMigrations(applied map[string]struct{}, files []string, renameSets ...[]migrationFilenameRename) migrationPlan {
	names := maps.Clone(applied)
	var plan migrationPlan
	for _, renames := range renameSets {
		for _, r := range renames {
			if _, ok := names[r.from]; !ok {
				continue
			}
			plan.renames = true
			delete(names, r.from)
			names[r.to] = struct{}{}
		}
	}
	for _, file := range files {
		if _, ok := names[file]; !ok {
			plan.pending = append(plan.pending, file)
		}
	}
	return plan
}

type rowQuerier interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

const (
	sqliteVersionTableQuery   = "SELECT COUNT(*) > 0 FROM sqlite_master WHERE type = 'table' AND name = 'database_version'"
	postgresVersionTableQuery = "SELECT to_regclass('database_version') IS NOT NULL"
)

func readVersionRecord(ctx context.Context, q rowQuerier, tableQuery string) (versionRecord, error) {
	var exists bool
	if err := q.QueryRowContext(ctx, tableQuery).Scan(&exists); err != nil {
		return versionRecord{}, fmt.Errorf("look for the version record: %w", err)
	}
	if !exists {
		return versionRecord{}, nil
	}
	var lastOpened string
	var lastStable sql.NullString
	err := q.QueryRowContext(ctx, "SELECT last_opened, last_stable FROM database_version WHERE id = 1").Scan(&lastOpened, &lastStable)
	if errors.Is(err, sql.ErrNoRows) {
		return versionRecord{}, nil
	}
	if err != nil {
		return versionRecord{}, fmt.Errorf("read the version record: %w", err)
	}
	return versionRecord{found: true, lastOpened: lastOpened, lastStable: lastStable.String}, nil
}

func (db *DB) writeVersionRecord(ctx context.Context, tx *sql.Tx, running string, changed bool) error {
	opened := canonicalVersion(running)
	if opened == "" {
		return nil
	}
	query := `INSERT INTO database_version (id, last_opened, last_stable) VALUES (1, ?, ?)
		ON CONFLICT (id) DO UPDATE SET last_opened = excluded.last_opened, last_stable = excluded.last_stable`
	var stable sql.NullString
	switch {
	case buildinfo.IsRelease(opened):
		stable = sql.NullString{String: opened, Valid: true}
	case !changed:
		query = `INSERT INTO database_version (id, last_opened, last_stable) VALUES (1, ?, ?)
			ON CONFLICT (id) DO UPDATE SET last_opened = excluded.last_opened`
	}
	if _, err := tx.ExecContext(ctx, db.bindQuery(query), opened, stable); err != nil {
		return fmt.Errorf("write the version record: %w", err)
	}
	return nil
}
