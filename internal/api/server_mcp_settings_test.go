// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

const mcpSettingsPath = "/api/mcp-settings"

func freshMCPSettings(t *testing.T) func(*Dependencies) {
	return func(deps *Dependencies) {
		deps.MCPSettingsStore = models.NewMCPSettingsStore(testdb.NewMigratedSQLite(t, "fresh-mcp-settings"))
	}
}

func TestMCPEndpointFollowsTheMCPSettingWithNoRestart(t *testing.T) {
	rig := newPermissionRig(t, freshMCPSettings(t))
	key := rig.key(t, models.AllPermissions()...)
	cookie := rig.sessionCookie(t)

	status, body := rig.send(t, http.MethodGet, mcpSettingsPath, key, nil)
	require.Equal(t, http.StatusOK, status, body)
	require.JSONEq(t, `{"enabled":false,"allowDeletes":false}`, body, "a fresh database has both settings off")
	for _, k := range []string{key, ""} {
		resp, body := postMCP(t, rig.url, k, nil)
		require.Equal(t, http.StatusNotFound, resp.StatusCode, "key %q: %s", k, body)
	}

	status, body = rig.sendBody(t, http.MethodPut, mcpSettingsPath, "", cookie, `{"enabled":true,"allowDeletes":false}`)
	require.Equal(t, http.StatusOK, status, body)
	require.JSONEq(t, `{"enabled":true,"allowDeletes":false}`, body)
	resp, body := postMCP(t, rig.url, key, nil)
	require.Equal(t, http.StatusOK, resp.StatusCode, body)
	require.Contains(t, body, `"list_instances"`)

	status, body = rig.sendBody(t, http.MethodPut, mcpSettingsPath, "", cookie, `{"enabled":false,"allowDeletes":true}`)
	require.Equal(t, http.StatusOK, status, body)
	resp, body = postMCP(t, rig.url, key, nil)
	require.Equal(t, http.StatusNotFound, resp.StatusCode, body)

	status, body = rig.send(t, http.MethodGet, mcpSettingsPath, key, nil)
	require.Equal(t, http.StatusOK, status, body)
	require.JSONEq(t, `{"enabled":false,"allowDeletes":true}`, body)
}

func TestMCPSettingsWriteTakesBothFields(t *testing.T) {
	rig := newPermissionRig(t, freshMCPSettings(t))
	cookie := rig.sessionCookie(t)
	for _, body := range []string{`{}`, `{"enabled":true}`, `{"allowDeletes":true}`, `{"enabled":"yes","allowDeletes":false}`} {
		status, answer := rig.sendBody(t, http.MethodPut, mcpSettingsPath, "", cookie, body)
		require.Equal(t, http.StatusBadRequest, status, "%s: %s", body, answer)
	}
	settings, err := rig.deps.MCPSettingsStore.Get(t.Context())
	require.NoError(t, err)
	require.Equal(t, models.MCPSettings{}, settings)
}

func TestMCPSettingsWriteRefusesEveryAPIKey(t *testing.T) {
	rig := newPermissionRig(t, freshMCPSettings(t))
	for _, perms := range [][]models.Permission{models.AllPermissions(), {{Area: models.AreaSettings, Level: models.LevelWrite}}} {
		status, body := rig.sendBody(t, http.MethodPut, mcpSettingsPath, rig.key(t, perms...), nil, `{"enabled":true,"allowDeletes":true}`)
		require.Equal(t, http.StatusForbidden, status)
		require.Equal(t, browserOnlyBody, body)
	}
	settings, err := rig.deps.MCPSettingsStore.Get(t.Context())
	require.NoError(t, err)
	require.Equal(t, models.MCPSettings{}, settings)
}

func TestMCPSettingsRoutesAnswer404WhileTheExperimentalFeatureIsOff(t *testing.T) {
	rig := newPermissionRig(t, func(deps *Dependencies) { deps.Experimental = experimental.New(nil) })
	key := rig.key(t, models.AllPermissions()...)
	cookie := rig.sessionCookie(t)

	status, body := rig.send(t, http.MethodGet, mcpSettingsPath, key, nil)
	require.Equal(t, http.StatusNotFound, status, body)
	status, body = rig.send(t, http.MethodGet, mcpSettingsPath, "", cookie)
	require.Equal(t, http.StatusNotFound, status, body)
	status, body = rig.sendBody(t, http.MethodPut, mcpSettingsPath, "", cookie, `{"enabled":true,"allowDeletes":true}`)
	require.Equal(t, http.StatusNotFound, status, body)
	status, body = rig.sendBody(t, http.MethodPut, mcpSettingsPath, key, nil, `{"enabled":true,"allowDeletes":true}`)
	require.Equal(t, http.StatusNotFound, status, body)
}

func TestMCPOperationToolsRefuseTheMCPSettings(t *testing.T) {
	rig := newPermissionRig(t)
	session := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))
	for _, operation := range []string{"GET /mcp-settings", "PUT /mcp-settings"} {
		result := callTool(t, session, "read_operation", `{"operation":"`+operation+`"}`)
		require.True(t, result.IsError, "%s ran: %s", operation, toolText(result))
		require.Contains(t, toolText(result), reasonMCPSettings, operation)
	}
}
