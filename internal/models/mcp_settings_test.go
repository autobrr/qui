// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestMCPSettingsStoreSQLite(t *testing.T) {
	checkMCPSettingsStore(t, models.NewMCPSettingsStore(testdb.NewMigratedSQLite(t, "mcp-settings")))
}

func TestMCPSettingsStorePostgresIntegration(t *testing.T) {
	checkMCPSettingsStore(t, models.NewMCPSettingsStore(testdb.NewMigratedPostgres(t, "mcp-settings")))
}

func checkMCPSettingsStore(t *testing.T, store *models.MCPSettingsStore) {
	t.Helper()
	ctx := t.Context()

	settings, err := store.Get(ctx)
	require.NoError(t, err)
	require.Equal(t, models.MCPSettings{}, settings, "a fresh database has MCP and Allow deletes off")

	for _, want := range []models.MCPSettings{
		{Enabled: true},
		{Enabled: true, AllowDeletes: true},
		{AllowDeletes: true},
		{},
	} {
		require.NoError(t, store.Set(ctx, want))
		settings, err = store.Get(ctx)
		require.NoError(t, err)
		require.Equal(t, want, settings)
	}
}
