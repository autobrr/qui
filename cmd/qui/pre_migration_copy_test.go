// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/spf13/cobra"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/services/systemnotice"
)

const copyWarning = "qui could not save a copy of the database for this update, so there is no way back to the previous version"

type copyOutcome string

const (
	copySaved  copyOutcome = "saved copy"
	copyFailed copyOutcome = "failed copy"
)

func setUpNextOpen(t *testing.T, configDir string, outcome copyOutcome) {
	t.Helper()
	db, err := database.New(databasePath(configDir), "v1.38.0")
	require.NoError(t, err)
	_, err = db.Conn().ExecContext(t.Context(), "DELETE FROM migrations WHERE filename = ?", "139_add_database_version.sql")
	require.NoError(t, err)
	require.NoError(t, db.Close())
	if outcome == copyFailed {
		require.NoError(t, os.Mkdir(filepath.Join(configDir, "qui-v1.38.0.db"), 0o750))
	}
}

func TestOnlyAFailedPreMigrationCopyOpensTheNotice(t *testing.T) {
	for _, outcome := range []copyOutcome{copySaved, copyFailed} {
		t.Run(string(outcome), func(t *testing.T) {
			configDir := filepath.Join(t.TempDir(), "config")
			prepareConfigDir(t, configDir)
			setUpNextOpen(t, configDir, outcome)
			db, copied, err := database.Open(database.OpenOptions{
				Engine:     "sqlite",
				SQLitePath: databasePath(configDir),
				Version:    "v1.39.0",
				Migrations: database.EmbeddedMigrations(),
			})
			require.NoError(t, err)
			require.NoError(t, db.Close())
			notices := systemnotice.New(nil)

			reportPreMigrationCopy(notices, copied)

			open := notices.List()
			if outcome != copyFailed {
				require.Empty(t, open)
				return
			}
			require.Len(t, open, 1)
			require.Equal(t, systemnotice.PreMigrationCopyFailed, open[0].Kind)
			require.Equal(t, systemnotice.SeverityWarning, open[0].Severity)
			require.Contains(t, open[0].Cause, "qui-v1.38.0.db")
			require.NoError(t, notices.Dismiss(t.Context(), systemnotice.PreMigrationCopyFailed))
			require.Empty(t, notices.List())
		})
	}
}

func TestUserCommandsPrintTheWarningOnlyWhenTheCopyFails(t *testing.T) {
	createUser := func(configDir string) []string {
		return []string{"--config-dir", configDir, "--username", "testuser", "--password", "testpassword123"}
	}
	commands := []struct {
		name    string
		command func() *cobra.Command
		args    func(configDir string) []string
		setUp   func(t *testing.T, configDir string)
	}{
		{name: "create-user", command: RunCreateUserCommand, args: createUser, setUp: func(*testing.T, string) {}},
		{
			name:    "change-password",
			command: RunChangePasswordCommand,
			args: func(configDir string) []string {
				return []string{"--config-dir", configDir, "--username", "testuser", "--new-password", "newpassword456"}
			},
			setUp: func(t *testing.T, configDir string) {
				mustRunUserCommand(t, RunCreateUserCommand(), createUser(configDir)...)
			},
		},
	}
	for _, tc := range commands {
		for _, outcome := range []copyOutcome{copySaved, copyFailed} {
			t.Run(tc.name+"/"+string(outcome), func(t *testing.T) {
				configDir := filepath.Join(t.TempDir(), "config")
				prepareConfigDir(t, configDir)
				tc.setUp(t, configDir)
				setUpNextOpen(t, configDir, outcome)

				output := mustRunUserCommand(t, tc.command(), tc.args(configDir)...)

				if outcome == copyFailed {
					assert.Contains(t, output, copyWarning)
					assert.Contains(t, output, "qui-v1.38.0.db")
				} else {
					assert.NotContains(t, output, copyWarning)
				}
			})
		}
	}
}
