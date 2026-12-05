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

func TestMCPSettingsStoreUpdateSQLite(t *testing.T) {
	checkMCPSettingsUpdate(t, models.NewMCPSettingsStore(testdb.NewMigratedSQLite(t, "mcp-settings-update")))
}

func TestMCPSettingsStoreUpdatePostgresIntegration(t *testing.T) {
	checkMCPSettingsUpdate(t, models.NewMCPSettingsStore(testdb.NewMigratedPostgres(t, "mcp-settings-update")))
}

func checkMCPSettingsUpdate(t *testing.T, store *models.MCPSettingsStore) {
	t.Helper()
	for _, step := range []struct {
		name                  string
		enabled, allowDeletes *bool
		want                  models.MCPSettings
	}{
		{"deletes on before the first save keeps both off", nil, new(true), models.MCPSettings{}},
		{"MCP on", new(true), nil, models.MCPSettings{Enabled: true}},
		{"deletes on", nil, new(true), models.MCPSettings{Enabled: true, AllowDeletes: true}},
		{"MCP on again keeps deletes", new(true), nil, models.MCPSettings{Enabled: true, AllowDeletes: true}},
		{"deletes off keeps MCP", nil, new(false), models.MCPSettings{Enabled: true}},
		{"both on", new(true), new(true), models.MCPSettings{Enabled: true, AllowDeletes: true}},
		{"MCP off turns deletes off", new(false), new(true), models.MCPSettings{}},
		{"deletes on while MCP is off stays off", nil, new(true), models.MCPSettings{}},
	} {
		got, err := store.Update(t.Context(), step.enabled, step.allowDeletes)
		require.NoError(t, err, step.name)
		require.Equal(t, step.want, got, step.name)
		stored, err := store.Get(t.Context())
		require.NoError(t, err, step.name)
		require.Equal(t, step.want, stored, step.name)
	}
}
