// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

//go:build unix

package database

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestNew_DatabaseFilesOwnerOnly(t *testing.T) {
	old := syscall.Umask(0)
	defer syscall.Umask(old)

	dbPath := filepath.Join(t.TempDir(), "test.db")
	db, err := New(dbPath, "")
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, db.Close()) })

	for _, suffix := range []string{"", "-wal", "-shm"} {
		p := dbPath + suffix
		info, statErr := os.Stat(p)
		if statErr != nil {
			if suffix == "" {
				t.Fatalf("stat %s: %v", p, statErr)
			}
			continue
		}
		if got := info.Mode().Perm(); got != 0o600 {
			t.Errorf("%s mode = %04o, want 0600 (must not be loosened by umask)", p, got)
		}
	}
}

func TestPreMigrationCopyIsOwnerOnly(t *testing.T) {
	old := syscall.Umask(0)
	defer syscall.Umask(old)

	dir := t.TempDir()
	dbPath := filepath.Join(dir, "qui.db")
	openForCopy(t, dbPath, "v1.38.0", copyTestMigrations(t))

	copied := openForCopy(t, dbPath, "v1.39.0-nightly.20261201", copyTestMigrations(t, "a"))

	require.NoError(t, copied.Err)
	info, err := os.Stat(copied.Path)
	require.NoError(t, err)
	require.Equal(t, os.FileMode(0o600), info.Mode().Perm())
}
