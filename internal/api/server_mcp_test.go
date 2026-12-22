// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"io"
	"maps"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/api/middleware"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/secrets"
)

const mcpToolsList = `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`

var mcpToolInputs = map[string]string{
	"list_instances":           `{}`,
	"get_torrent":              `{"instance_id":1,"hash":"` + stubHashA + `"}`,
	"search_operations":        `{"words":"torrent trackers web seeds","limit":50}`,
	"get_operation":            `{"operation":"GET /instances/{instanceID}/torrents/{hash}/webseeds"}`,
	"read_operation":           `{"operation":"GET /instances/{instanceID}/torrents/{hash}/webseeds","path":{"instanceID":1,"hash":"` + stubHashA + `"}}`,
	"run_operation":            `{"operation":"POST /instances/{instanceID}/rss/items/refresh","path":{"instanceID":1},"body":{"itemPath":"Feed"}}`,
	"write_operation":          `{"operation":"POST /instances/{instanceID}/rss/rules","path":{"instanceID":1},"body":{"name":"mcp","rule":{"enabled":false,"mustContain":"Show"}}}`,
	"get_automation_reference": `{}`,
	"list_automations":         `{"instance_id":1}`,
	"list_automation_activity": `{"instance_id":1}`,
	"preview_automation":       `{"instance_id":1,"rule":` + mcpPreviewRule + `}`,
	"search_torrents":          `{"instance_id":1,"fields":["name","tracker","tags","category","save_path","content_path","tracker_health"]}`,
	"summarize_torrents":       `{"instance_id":1}`,
	"dry_run_automation":       `{"instance_id":1,"rule":` + mcpPreviewRule + `}`,
	"save_automation":          `{"instance_id":1,"rule":` + mcpPreviewRule + `}`,
	"add_torrent":              `{"instance_id":1,"links":["` + stubMagnet + `"],"category":"tv","tags":["mcp"]}`,
	"set_speed_limits":         `{"instance_id":1,"upload_limit":5000000,"alternative_speed_limits":true}`,
	"change_torrents":          `{"instance_id":1,"action":"recheck","hashes":["` + stubHashA + `"]}`,
	"delete_torrents":          `{"instance_id":1,"hashes":["` + stubHashA + `"],"delete_files":false,"expected_count":1}`,
	"delete_operation":         `{"operation":"DELETE /instances/{instanceID}/rss/rules/{ruleName}","path":{"instanceID":1,"ruleName":"rule"}}`,
	"read_logs":                `{"file":"qui.log"}`,
}

var (
	readOnlyMCPTools = []string{"get_automation_reference", "get_operation", "get_torrent", "list_automation_activity", "list_automations", "list_instances",
		"preview_automation", "read_logs", "read_operation", "search_operations", "search_torrents", "summarize_torrents"}
	everyMCPTool = []string{"add_torrent", "change_torrents", "delete_operation", "delete_torrents", "dry_run_automation", "get_automation_reference", "get_operation", "get_torrent", "list_automation_activity", "list_automations",
		"list_instances", "preview_automation", "read_logs", "read_operation", "run_operation", "save_automation", "search_operations", "search_torrents", "set_speed_limits",
		"summarize_torrents", "write_operation"}
)

type apiKeyTransport struct {
	key  string
	base http.RoundTripper
}

func (t apiKeyTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	if t.key != "" {
		r.Header.Set("X-API-Key", t.key)
	}
	return t.base.RoundTrip(r)
}

func mcpClientFor(t *testing.T, baseURL, key string) *mcp.ClientSession {
	t.Helper()
	client := mcp.NewClient(&mcp.Implementation{Name: "qui-test", Version: "test"}, nil)
	session, err := client.Connect(t.Context(), &mcp.StreamableClientTransport{
		Endpoint:   baseURL + "/api/mcp",
		HTTPClient: &http.Client{Transport: apiKeyTransport{key: key, base: http.DefaultTransport}},
		MaxRetries: -1,
	}, nil)
	require.NoError(t, err)
	t.Cleanup(func() { _ = session.Close() })
	return session
}

func turnMCPOn(t *testing.T, deps *Dependencies) {
	t.Helper()
	require.NoError(t, deps.MCPSettingsStore.Set(t.Context(), models.MCPSettings{Enabled: true}))
}

func (rig *permissionRig) mcpClient(t *testing.T, key string) *mcp.ClientSession {
	t.Helper()
	return mcpClientFor(t, rig.url, key)
}

func toolNames(t *testing.T, session *mcp.ClientSession) []string {
	t.Helper()
	listed, err := session.ListTools(t.Context(), nil)
	require.NoError(t, err)
	names := make([]string, 0, len(listed.Tools))
	for _, tool := range listed.Tools {
		names = append(names, tool.Name)
	}
	slices.Sort(names)
	return names
}

func callTool(t *testing.T, session *mcp.ClientSession, name, arguments string) *mcp.CallToolResult {
	t.Helper()
	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: name, Arguments: jsontext.Value(arguments)})
	require.NoError(t, err, name)
	return result
}

func standInFor(t *testing.T, session *mcp.ClientSession, hash string) string {
	t.Helper()
	answer := structured[struct {
		Answer struct {
			Values []string `json:"values"`
		} `json:"answer"`
	}](t, callTool(t, session, "read_operation",
		`{"operation":"POST /instances/{instanceID}/torrents/field","path":{"instanceID":1},"body":{"field":"hash","hashes":["`+hash+`"]}}`))
	require.Len(t, answer.Answer.Values, 1, "instance 1 has no torrent %s", hash)
	require.True(t, strings.HasPrefix(answer.Answer.Values[0], "qui-"), "%s is no stand-in", answer.Answer.Values[0])
	return answer.Answer.Values[0]
}

func standInsFor(t *testing.T, session *mcp.ClientSession, hashes ...string) []string {
	t.Helper()
	standIns := make([]string, len(hashes))
	for i, hash := range hashes {
		standIns[i] = standInFor(t, session, hash)
	}
	return standIns
}

func toolText(result *mcp.CallToolResult) string {
	var text strings.Builder
	for _, content := range result.Content {
		if c, ok := content.(*mcp.TextContent); ok {
			text.WriteString(c.Text)
		}
	}
	return text.String()
}

func (rig *secretsRig) plantedValue(t *testing.T, name string) string {
	t.Helper()
	for _, secret := range rig.planted {
		if secret.name == name {
			return secret.value
		}
	}
	t.Fatalf("the rig plants no %s", name)
	return ""
}

func authDisabled(deps *Dependencies) {
	deps.Config.Config.AuthDisabled = true
	deps.Config.Config.IAcknowledgeThisIsABadIdea = true
	deps.Config.Config.AuthDisabledAllowedCIDRs = []string{"127.0.0.1/32"}
}

func postMCP(t *testing.T, url, key string, header http.Header) (*http.Response, string) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, url+"/api/mcp", strings.NewReader(mcpToolsList))
	require.NoError(t, err)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	if key != "" {
		req.Header.Set("X-API-Key", key)
	}
	maps.Copy(req.Header, header)
	if host := header.Get("Host"); host != "" {
		req.Host = host
	}
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	return resp, string(body)
}

func TestMCPEndpointSignIn(t *testing.T) {
	rig := newPermissionRig(t)
	key := rig.key(t, models.AllPermissions()...)

	t.Run("a valid key gets a private answer", func(t *testing.T) {
		resp, body := postMCP(t, rig.url, key, nil)
		require.Equal(t, http.StatusOK, resp.StatusCode, body)
		require.Contains(t, resp.Header.Get("Cache-Control"), "private")
		require.Contains(t, body, `"list_instances"`)
	})

	t.Run("no key and a wrong key get the refusals of the rest of the API", func(t *testing.T) {
		for _, key := range []string{"", "not-a-key"} {
			wantStatus, wantBody := rig.send(t, http.MethodGet, "/api/instances", key, nil)
			require.Contains(t, []int{http.StatusUnauthorized, http.StatusForbidden}, wantStatus)
			resp, body := postMCP(t, rig.url, key, nil)
			require.Equal(t, wantStatus, resp.StatusCode, "key %q", key)
			require.Equal(t, wantBody, body, "key %q", key)
		}
	})

	t.Run("a browser session with no key is refused", func(t *testing.T) {
		cookie := rig.sessionCookie(t)
		status, body := rig.send(t, http.MethodGet, "/api/instances", "", cookie)
		require.Equal(t, http.StatusOK, status, "the session signs in to the rest of the API: %s", body)

		resp, body := postMCP(t, rig.url, "", http.Header{"Cookie": {cookie.String()}, "X-Requested-With": {"XMLHttpRequest"}})
		require.Equal(t, http.StatusForbidden, resp.StatusCode)
		require.Equal(t, middleware.APIKeyOnlyBody+"\n", body)
	})

	t.Run("an Origin of another site is refused", func(t *testing.T) {
		resp, body := postMCP(t, rig.url, key, http.Header{"Origin": {"https://evil.example.invalid"}})
		require.Equal(t, http.StatusForbidden, resp.StatusCode, body)

		resp, body = postMCP(t, rig.url, key, http.Header{"Sec-Fetch-Site": {"cross-site"}})
		require.Equal(t, http.StatusForbidden, resp.StatusCode, body)

		resp, body = postMCP(t, rig.url, key, http.Header{"Origin": {rig.url}})
		require.Equal(t, http.StatusOK, resp.StatusCode, "the Origin of qui itself passes: %s", body)
	})
}

func TestMCPEndpointBehindAReverseProxyFollowsAllowedHosts(t *testing.T) {
	proxied := http.Header{"Host": {"qui.example.test"}}

	t.Run("any host name while allowedHosts is unset", func(t *testing.T) {
		rig := newPermissionRig(t)
		resp, body := postMCP(t, rig.url, rig.key(t, models.AllPermissions()...), proxied)
		require.Equal(t, http.StatusOK, resp.StatusCode, body)
	})

	t.Run("only a listed host name while allowedHosts is set", func(t *testing.T) {
		rig := newPermissionRig(t, func(deps *Dependencies) {
			deps.Config.Config.AllowedHosts = []string{"qui.example.test", "127.0.0.1", "localhost"}
		})
		key := rig.key(t, models.AllPermissions()...)
		resp, body := postMCP(t, rig.url, key, proxied)
		require.Equal(t, http.StatusOK, resp.StatusCode, body)

		resp, body = postMCP(t, rig.url, key, http.Header{"Host": {"other.example.test"}})
		require.Equal(t, http.StatusBadRequest, resp.StatusCode, body)
		require.Equal(t, "Host is not permitted by allowedHosts\n", body)
	})
}

func TestMCPToolListFollowsThePermissionsOfTheKey(t *testing.T) {
	rig := newPermissionRig(t)
	for _, tc := range []struct {
		name  string
		perms []models.Permission
		want  []string
	}{
		{"every Permission", models.AllPermissions(), everyMCPTool},
		{"read-only", readPermissions(), readOnlyMCPTools},
		{"one area", []models.Permission{{Area: models.AreaTorrents, Level: models.LevelWrite}}, []string{"add_torrent", "change_torrents", "delete_operation", "delete_torrents", "get_operation", "get_torrent", "read_operation", "search_operations", "search_torrents", "summarize_torrents", "write_operation"}},
		{"instances at the write level", []models.Permission{{Area: models.AreaInstances, Level: models.LevelWrite}}, []string{"delete_operation", "get_operation", "list_instances", "read_operation", "search_operations", "set_speed_limits", "write_operation"}},
		{"one area at the run level", []models.Permission{{Area: models.AreaDirScan, Level: models.LevelRun}}, []string{"delete_operation", "get_operation", "read_operation", "run_operation", "search_operations"}},
		{"Automations: read", []models.Permission{{Area: models.AreaAutomations, Level: models.LevelRead}}, []string{"get_automation_reference", "get_operation",
			"list_automation_activity", "list_automations", "preview_automation", "read_operation", "search_operations"}},
		{"Automations: run", []models.Permission{{Area: models.AreaAutomations, Level: models.LevelRun}}, []string{"delete_operation", "dry_run_automation", "get_operation",
			"read_operation", "search_operations"}},
		{"Automations: write", []models.Permission{{Area: models.AreaAutomations, Level: models.LevelWrite}}, []string{"delete_operation", "dry_run_automation", "get_automation_reference",
			"get_operation", "list_automation_activity", "list_automations", "preview_automation", "read_operation", "save_automation", "search_operations"}},
		{"no Permission", nil, []string{}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, toolNames(t, rig.mcpClient(t, rig.key(t, tc.perms...))))
		})
	}

	t.Run("an Instance limit hides run_operation when its every Operation spans every instance", func(t *testing.T) {
		key := newUsedAPIKey(t, rig.authDB, "limited", []models.Permission{{Area: models.AreaDirScan, Level: models.LevelRun}}, []int{1})
		require.Equal(t, []string{"delete_operation", "get_operation", "read_operation", "search_operations"}, toolNames(t, rig.mcpClient(t, key)))
	})

	t.Run("each tool declares its answer and its hints for hosts", func(t *testing.T) {
		deletes := []string{"delete_operation", "delete_torrents"}
		changes := append([]string{"add_torrent", "change_torrents", "dry_run_automation", "run_operation", "save_automation", "set_speed_limits", "write_operation"}, deletes...)
		overwrites := append([]string{"change_torrents", "save_automation", "write_operation"}, deletes...)
		reachesOutside := append([]string{"add_torrent", "change_torrents", "read_operation", "run_operation", "write_operation"}, deletes...)
		listed, err := rig.mcpClient(t, rig.key(t, models.AllPermissions()...)).ListTools(t.Context(), nil)
		require.NoError(t, err)
		for _, tool := range listed.Tools {
			require.NotNil(t, tool.OutputSchema, tool.Name)
			require.NotNil(t, tool.Annotations, tool.Name)
			require.Equal(t, !slices.Contains(changes, tool.Name), tool.Annotations.ReadOnlyHint, tool.Name)
			require.NotNil(t, tool.Annotations.OpenWorldHint, tool.Name)
			require.Equal(t, slices.Contains(reachesOutside, tool.Name), *tool.Annotations.OpenWorldHint, tool.Name)
			if slices.Contains(changes, tool.Name) {
				require.NotNil(t, tool.Annotations.DestructiveHint, tool.Name)
				require.Equal(t, slices.Contains(overwrites, tool.Name), *tool.Annotations.DestructiveHint, "%s can overwrite a value", tool.Name)
			}
			require.Equal(t, slices.Contains(deletes, tool.Name), tool.Meta["anthropic/requiresUserInteraction"] == true, "%s asks the host to withhold one-tap approval", tool.Name)
		}
	})
}

func TestMCPToolsHoldTheInstanceLimit(t *testing.T) {
	rig := newSecretsRig(t)
	other, err := rig.deps.InstanceStore.Create(t.Context(), "other", "http://127.0.0.1:1", "admin", "secret", nil, nil, false, nil)
	require.NoError(t, err)
	session := rig.mcpClient(t, newUsedAPIKey(t, rig.authDB, "limited", models.AllPermissions(), []int{other.ID}))

	result := callTool(t, session, "get_torrent", mcpToolInputs["get_torrent"])
	require.True(t, result.IsError, toolText(result))
	require.Contains(t, toolText(result), "API key cannot reach instance 1")

	result = callTool(t, session, "list_instances", mcpToolInputs["list_instances"])
	require.False(t, result.IsError, toolText(result))
	var listed struct {
		Instances []struct {
			ID int `json:"id"`
		} `json:"instances"`
	}
	raw, err := json.Marshal(result.StructuredContent)
	require.NoError(t, err)
	require.NoError(t, json.Unmarshal(raw, &listed))
	require.Len(t, listed.Instances, 1)
	require.Equal(t, other.ID, listed.Instances[0].ID)
}

func TestMCPToolsGiveNoPlantedSecret(t *testing.T) {
	for _, tc := range []struct {
		name  string
		setup []func(*Dependencies)
		key   func(*secretsRig) string
	}{
		{"a key with every Permission", nil, func(rig *secretsRig) string { return rig.key(t, models.AllPermissions()...) }},
		{"authentication disabled", []func(*Dependencies){authDisabled}, func(*secretsRig) string { return "" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			logDir := t.TempDir()
			rig := newSecretsRig(t, append(slices.Clone(tc.setup), logsIn(logDir), allowMCPDeletes(t))...)
			rig.writeLogWithSecrets(t, logDir)
			key := tc.key(rig)

			status, trackers := rig.answer(t, routeKey{http.MethodGet, "/api/instances/{instanceID}/torrents/{hash}/trackers"}, key, nil)
			require.Equal(t, http.StatusOK, status)
			require.Contains(t, trackers, rig.plantedValue(t, "announce path key"), "the API itself shows this reader the passkey, so the MCP answers below prove the hiding")

			session := rig.mcpClient(t, key)
			require.Equal(t, everyMCPTool, toolNames(t, session))
			for _, name := range toolNames(t, session) {
				input, ok := mcpToolInputs[name]
				require.True(t, ok, "%s has no input in mcpToolInputs, so this test cannot read it", name)
				result := callTool(t, session, name, input)
				require.False(t, result.IsError, "%s: %s", name, toolText(result))
				answer, err := json.Marshal(result)
				require.NoError(t, err)
				for _, secret := range rig.planted {
					assert.NotContains(t, string(answer), secret.value, "%s gives the %s", name, secret.name)
				}
				assertHiddenFromMCP(t, name, string(answer))
			}

			var torrent struct {
				Properties struct {
					Comment string `json:"comment"`
				} `json:"properties"`
				Trackers []struct {
					URL     string `json:"url"`
					Message string `json:"message"`
				} `json:"trackers"`
				Files []struct {
					Name string `json:"name"`
				} `json:"files"`
			}
			raw, err := json.Marshal(callTool(t, session, "get_torrent", mcpToolInputs["get_torrent"]).StructuredContent)
			require.NoError(t, err)
			require.NoError(t, json.Unmarshal(raw, &torrent))
			require.Empty(t, torrent.Properties.Comment)
			hidden := 0
			for _, tracker := range torrent.Trackers {
				if secrets.IsPseudoTrackerLabel(tracker.URL) {
					continue
				}
				require.Equal(t, secrets.Origin(tracker.URL), tracker.URL, "tracker %q is not in Hidden form", tracker.URL)
				hidden++
			}
			require.Positive(t, hidden)
			require.Len(t, torrent.Files, 1)
		})
	}
}

func TestMCPClientOutlivesARestartOfQui(t *testing.T) {
	deps, db := newTestDependenciesWithDB(t)
	turnMCPOn(t, deps)
	key := newUsedAPIKey(t, db, "script", models.AllPermissions(), nil)

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	address := listener.Addr().String()
	serve := func(listener net.Listener) *httptest.Server {
		router, err := NewServer(deps).Handler()
		require.NoError(t, err)
		srv := &httptest.Server{Listener: listener, Config: &http.Server{Handler: router}}
		srv.Start()
		return srv
	}

	first := serve(listener)
	session := mcpClientFor(t, first.URL, key)
	require.Equal(t, everyMCPTool, toolNames(t, session))
	first.Close()

	listener, err = net.Listen("tcp", address)
	require.NoError(t, err)
	second := serve(listener)
	t.Cleanup(second.Close)

	result := callTool(t, session, "list_instances", `{}`)
	require.False(t, result.IsError, toolText(result))
}
