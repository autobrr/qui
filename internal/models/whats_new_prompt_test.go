// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models_test

import (
	"slices"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestWhatsNewPromptStartRules(t *testing.T) {
	runWhatsNewPromptStartRules(t, func(t *testing.T) *database.DB { return testdb.NewMigratedSQLite(t, "whats-new-prompt") })
}

func TestWhatsNewPromptStartRulesPostgresIntegration(t *testing.T) {
	runWhatsNewPromptStartRules(t, func(t *testing.T) *database.DB { return testdb.NewMigratedPostgres(t, "whats-new-prompt") })
}

func runWhatsNewPromptStartRules(t *testing.T, newDB func(t *testing.T) *database.DB) {
	t.Helper()

	tests := []struct {
		name             string
		existingDatabase bool
		stored           string
		starts           []string
		clearAfter       int
		waitsFor         []string
	}{
		{name: "a first start on a fresh install", starts: []string{"v1.37.2"}},
		{name: "a first start on an existing database", existingDatabase: true, starts: []string{"v1.37.2"}, waitsFor: []string{"v1.37.2"}},
		{name: "a restart after a first start on an existing database keeps the prompt", existingDatabase: true, starts: []string{"v1.37.2", "v1.37.2"}, waitsFor: []string{"v1.37.2"}},
		{name: "a development build on an existing database reads and writes nothing", existingDatabase: true, starts: []string{"pr-4906", "v1.38.0"}, waitsFor: []string{"v1.38.0"}},
		{name: "a newer version", starts: []string{"v1.37.2", "v1.38.0"}, waitsFor: []string{"v1.38.0"}},
		{name: "a rollback empties a waiting prompt", starts: []string{"v1.37.2", "v1.38.0", "v1.37.2"}},
		{name: "the same version keeps a waiting prompt", starts: []string{"v1.37.2", "v1.38.0", "v1.38.0"}, waitsFor: []string{"v1.38.0"}},
		{name: "the same version with another prefix still has the prompt", starts: []string{"v1.37.2", "v1.38.0", "1.38.0"}, waitsFor: []string{"v1.38.0", "1.38.0"}},
		{name: "three updates leave only the newest waiting", starts: []string{"v1.37.2", "v1.38.0-nightly.20261201", "v1.38.0-nightly.20261202", "v1.38.0-nightly.20261203"}, waitsFor: []string{"v1.38.0-nightly.20261203"}},
		{name: "a cleared prompt stays cleared after a restart", starts: []string{"v1.37.2", "v1.38.0", "v1.38.0"}, clearAfter: 2},
		{name: "a stored version that does not parse", stored: "not a version", starts: []string{"v1.38.0"}},
		{name: "a development build reads and writes nothing", starts: []string{"v1.37.2", "pr-4906", "v1.38.0"}, waitsFor: []string{"v1.38.0"}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			db := newDB(t)
			store := models.NewWhatsNewPromptStore(db)
			ctx := t.Context()
			if tt.stored != "" {
				_, err := db.ExecContext(ctx, `INSERT INTO whats_new_prompt (id, last_version, prompt_version) VALUES (1, ?, ?)`, tt.stored, tt.stored)
				require.NoError(t, err)
			}

			for i, running := range tt.starts {
				require.NoError(t, store.RecordStart(ctx, running, i == 0 && !tt.existingDatabase))
				if tt.clearAfter == i+1 {
					require.NoError(t, store.ClearPrompt(ctx))
				}
			}

			for _, running := range tt.starts {
				waits, err := store.PromptWaits(ctx, running)
				require.NoError(t, err)
				require.Equal(t, slices.Contains(tt.waitsFor, running), waits, running)
			}
		})
	}
}

func TestWhatsNewPromptStoreWithoutARowHasNoPrompt(t *testing.T) {
	store := models.NewWhatsNewPromptStore(testdb.NewMigratedSQLite(t, "whats-new-prompt-empty"))

	require.NoError(t, store.ClearPrompt(t.Context()))

	waits, err := store.PromptWaits(t.Context(), "v1.38.0")
	require.NoError(t, err)
	require.False(t, waits)
}
