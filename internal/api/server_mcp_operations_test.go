// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	qmcp "github.com/autobrr/qui/internal/mcp"
	"github.com/autobrr/qui/internal/models"
)

type operationMatch struct {
	Operation          string   `json:"operation"`
	Permission         string   `json:"permission"`
	Reach              string   `json:"reach"`
	Tools              []string `json:"tools"`
	KeyCanRun          bool     `json:"key_can_run"`
	MissingPermission  string   `json:"missing_permission"`
	NeedsEveryInstance bool     `json:"needs_every_instance"`
	OffLimits          string   `json:"off_limits"`
}

type searchAnswer struct {
	Matches []operationMatch `json:"matches"`
	Total   int              `json:"total"`
}

func structured[T any](t *testing.T, result *mcp.CallToolResult) T {
	t.Helper()
	require.False(t, result.IsError, toolText(result))
	raw, err := json.Marshal(result.StructuredContent)
	require.NoError(t, err)
	var out T
	require.NoError(t, json.Unmarshal(raw, &out))
	return out
}

func storedCatalog(t *testing.T) []qmcp.CatalogEntry {
	t.Helper()
	raw, err := os.ReadFile(operationCatalogFile)
	require.NoError(t, err)
	var entries []qmcp.CatalogEntry
	require.NoError(t, json.Unmarshal(raw, &entries))
	require.NotEmpty(t, entries)
	return entries
}

func isGeneralRead(entry qmcp.CatalogEntry) bool {
	return entry.Reach == qmcp.ReachGeneral && (entry.Permission == nil || entry.Permission.Level == models.LevelRead)
}

func readInput(t *testing.T, operation string, path, query map[string]string, body string) string {
	t.Helper()
	input := struct {
		Operation string            `json:"operation"`
		Path      map[string]string `json:"path,omitempty"`
		Query     map[string]string `json:"query,omitempty"`
		Body      jsontext.Value    `json:"body,omitzero"`
	}{Operation: operation, Path: path, Query: query}
	if body != "" {
		input.Body = jsontext.Value(body)
	}
	raw, err := json.Marshal(input)
	require.NoError(t, err)
	return string(raw)
}

func TestMCPSearchOperations(t *testing.T) {
	rig := newPermissionRig(t)
	session := rig.mcpClient(t, rig.key(t, readPermissions()...))
	search := func(t *testing.T, input string) searchAnswer {
		t.Helper()
		return structured[searchAnswer](t, callTool(t, session, "search_operations", input))
	}

	t.Run("pause torrents finds the bulk action through the listed values of its body", func(t *testing.T) {
		answer := search(t, `{"words":"pause torrents"}`)
		require.NotEmpty(t, answer.Matches)
		first := answer.Matches[0]
		require.Equal(t, "POST /instances/{instanceID}/torrents/bulk-action", first.Operation)
		require.Equal(t, "named tool", first.Reach)
		require.Equal(t, []string{"change_torrents", "delete_torrents"}, first.Tools)
		require.False(t, first.KeyCanRun, "a read-only key cannot change torrents")
		require.Equal(t, "Torrents: write", first.MissingPermission)
	})

	t.Run("an Off limits match gives its reason", func(t *testing.T) {
		answer := search(t, `{"words":"restore backup"}`)
		i := slices.IndexFunc(answer.Matches, func(m operationMatch) bool {
			return m.Operation == "POST /instances/{instanceID}/backups/runs/{runID}/restore"
		})
		require.GreaterOrEqual(t, i, 0, "%+v", answer.Matches)
		match := answer.Matches[i]
		require.Equal(t, "off limits", match.Reach)
		require.Equal(t, reasonRestore, match.OffLimits)
		require.False(t, match.KeyCanRun)
		require.Empty(t, match.Tools)
	})

	t.Run("a General read names read_operation, and this key may run it", func(t *testing.T) {
		answer := search(t, `{"words":"categories","area":"torrents"}`)
		i := slices.IndexFunc(answer.Matches, func(m operationMatch) bool { return m.Operation == "GET /instances/{instanceID}/categories" })
		require.GreaterOrEqual(t, i, 0, "%+v", answer.Matches)
		require.Equal(t, []string{"read_operation"}, answer.Matches[i].Tools)
		require.True(t, answer.Matches[i].KeyCanRun)
	})

	t.Run("a key with an Instance limit cannot run an Operation that spans every instance", func(t *testing.T) {
		limited := rig.mcpClient(t, newUsedAPIKey(t, rig.authDB, "limited", readPermissions(), []int{1}))
		answer := structured[searchAnswer](t, callTool(t, limited, "search_operations", `{"words":"live samples","area":"instances"}`))
		i := slices.IndexFunc(answer.Matches, func(m operationMatch) bool { return m.Operation == "GET /live-samples" })
		require.GreaterOrEqual(t, i, 0, "%+v", answer.Matches)
		require.False(t, answer.Matches[i].KeyCanRun)
		require.True(t, answer.Matches[i].NeedsEveryInstance)
		require.Empty(t, answer.Matches[i].MissingPermission)

		answer = search(t, `{"words":"live samples","area":"instances"}`)
		i = slices.IndexFunc(answer.Matches, func(m operationMatch) bool { return m.Operation == "GET /live-samples" })
		require.True(t, answer.Matches[i].KeyCanRun, "a key with no Instance limit runs it")
	})

	t.Run("an area limits the matches", func(t *testing.T) {
		answer := search(t, `{"words":"search","area":"indexers","limit":50}`)
		require.NotEmpty(t, answer.Matches)
		for _, match := range answer.Matches {
			require.True(t, strings.HasPrefix(match.Permission, "Indexers: "), "%+v", match)
		}
	})
}

func TestMCPGetOperation(t *testing.T) {
	rig := newPermissionRig(t)
	session := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))

	t.Run("the bulk action gives its parameters and its body", func(t *testing.T) {
		type bulkActionDetail struct {
			Tools      []string `json:"tools"`
			Parameters []struct {
				Name string `json:"name"`
				In   string `json:"in"`
			} `json:"parameters"`
			Body struct {
				Properties map[string]struct {
					Enum []string `json:"enum"`
				} `json:"properties"`
			} `json:"body"`
		}
		detail := structured[bulkActionDetail](t, callTool(t, session, "get_operation", `{"operation":"POST /api/instances/{instanceID}/torrents/bulk-action"}`))
		require.Equal(t, []string{"change_torrents", "delete_torrents"}, detail.Tools)
		require.Len(t, detail.Parameters, 1)
		require.Equal(t, "instanceID", detail.Parameters[0].Name)
		require.Contains(t, detail.Body.Properties["action"].Enum, "pause")
	})

	t.Run("every Operation of the catalog answers, and every General one has a summary", func(t *testing.T) {
		for _, entry := range storedCatalog(t) {
			detail := structured[struct {
				Summary string `json:"summary"`
				Reach   string `json:"reach"`
			}](t, callTool(t, session, "get_operation", `{"operation":"`+entry.Key()+`"}`))
			require.Equal(t, string(entry.Reach), detail.Reach, entry.Key())
			if entry.Reach == qmcp.ReachGeneral {
				require.NotEmpty(t, detail.Summary, "%s is General but the API description gives it no summary", entry.Key())
			}
		}
	})

	t.Run("an Operation that qui does not have is an error", func(t *testing.T) {
		result := callTool(t, session, "get_operation", `{"operation":"GET /nowhere"}`)
		require.True(t, result.IsError)
		require.Contains(t, toolText(result), "search_operations")
	})
}

func TestMCPReadOperationRuns(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, rig.key(t, readPermissions()...))

	t.Run("a GET with path parameters and a query", func(t *testing.T) {
		answer := structured[struct {
			Answer jsontext.Value `json:"answer"`
		}](t, callTool(t, session, "read_operation", readInput(t, "GET /instances/{instanceID}/getDirectoryContent",
			map[string]string{"instanceID": "1"}, map[string]string{"dirPath": "/data"}, "")))
		require.Equal(t, "[]", string(answer.Answer))

		result := callTool(t, session, "read_operation", readInput(t, "GET /instances/{instanceID}/getDirectoryContent", map[string]string{"instanceID": "1"}, nil, ""))
		require.True(t, result.IsError, "without its query the route refuses: %s", toolText(result))
	})

	t.Run("a read that uses POST", func(t *testing.T) {
		answer := structured[struct {
			Answer jsontext.Value `json:"answer"`
		}](t, callTool(t, session, "read_operation", `{"operation":"POST /instances/{instanceID}/torrents/field","path":{"instanceID":1},`+
			`"body":{"field":"name","hashes":["`+stubHashA+`"]}}`))
		require.Contains(t, string(answer.Answer), stubReleaseName)
	})

	t.Run("a magnet comes back in Hidden form", func(t *testing.T) {
		session := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))
		answer := structured[struct {
			Answer struct {
				Values []string `json:"values"`
			} `json:"answer"`
		}](t, callTool(t, session, "read_operation", `{"operation":"POST /instances/{instanceID}/torrents/field","path":{"instanceID":1},`+
			`"body":{"field":"magnet_uri","hashes":["`+stubHashA+`"]}}`))
		require.Len(t, answer.Answer.Values, 1)
		require.Equal(t, "magnet:?xt=urn%3Abtih%3A"+stubHashA+"&tr=https%3A%2F%2Ftracker.example.invalid", answer.Answer.Values[0])
	})

	t.Run("the Permission of the key holds", func(t *testing.T) {
		session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaLogs, Level: models.LevelRead}))
		result := callTool(t, session, "read_operation", readInput(t, "GET /instances/{instanceID}/categories", map[string]string{"instanceID": "1"}, nil, ""))
		require.True(t, result.IsError)
		require.Contains(t, toolText(result), "API key needs Torrents: read")
	})
}

func TestMCPReadOperationRefusesWhatItsReachKeepsFromIt(t *testing.T) {
	rig := newPermissionRig(t)
	session := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))
	refusal := func(t *testing.T, operation string) string {
		t.Helper()
		result := callTool(t, session, "read_operation", readInput(t, operation, map[string]string{"instanceID": "1"}, nil, ""))
		require.True(t, result.IsError, "%s ran: %s", operation, toolText(result))
		return toolText(result)
	}

	for _, tc := range []struct{ name, operation, want string }{
		{"a Named tool Operation names its tool", "GET /instances/{instanceID}/torrents", "`search_torrents` or `summarize_torrents`"},
		{"an Off limits Operation gives its reason", "POST /instances", reasonCredential},
		{"a Destructive Operation", "DELETE /instances/{instanceID}/categories", "deletes run through `delete_operation`"},
		{"a write Operation names write_operation", "PUT /instances/{instanceID}/categories", "run it through `write_operation`"},
		{"a run Operation names run_operation", "POST /cross-seed/run", "run it through `run_operation`"},
		{"an Operation that qui does not have", "GET /nowhere", "search_operations lists the Operations that exist"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.Contains(t, refusal(t, tc.operation), tc.want)
		})
	}

	t.Run("every Operation that is not a General read", func(t *testing.T) {
		for _, entry := range storedCatalog(t) {
			if isGeneralRead(entry) {
				continue
			}
			text := refusal(t, entry.Key())
			switch entry.Reach {
			case qmcp.ReachNamedTool:
				require.Contains(t, text, "`"+entry.Tools[0]+"`", entry.Key())
			case qmcp.ReachOffLimits:
				require.Contains(t, text, entry.Reason, entry.Key())
				require.True(t, strings.HasSuffix(entry.Reason, "do this in qui"), entry.Key())
			case qmcp.ReachDestructive:
				require.Contains(t, text, "deletes run through `delete_operation`", entry.Key())
			default:
				require.Contains(t, text, "_operation`", entry.Key())
				require.NotContains(t, text, "`read_operation`", entry.Key())
			}
		}
	})
}

func (rig *secretsRig) routerRoute(t *testing.T, entry qmcp.CatalogEntry) routeKey {
	t.Helper()
	for _, route := range rig.routes {
		if route.Method == entry.Method && strings.TrimSuffix(route.Path, "/") == "/api"+entry.Route {
			return route
		}
	}
	t.Fatalf("%s is in the catalog but not a route of the rig", entry.Key())
	return routeKey{}
}

func walkReadInput(t *testing.T, entry qmcp.CatalogEntry, request walkRequest) string {
	t.Helper()
	path := map[string]string{}
	for _, param := range routeParam.FindAllString(entry.Route, -1) {
		name := strings.Trim(param, "{}")
		path[name] = "1"
		if value, ok := walkPathValues[name]; ok {
			path[name] = value
		}
	}
	values, err := url.ParseQuery(strings.TrimPrefix(request.query, "?"))
	require.NoError(t, err)
	query := map[string]string{}
	for name := range values {
		query[name] = values.Get(name)
	}
	body := request.body
	if body == "" && entry.Method != http.MethodGet {
		body = "{}"
	}
	return readInput(t, entry.Key(), path, query, body)
}

var walkSecretFieldRequests = map[routeKey][]walkRequest{
	{http.MethodPost, "/api/instances/{instanceID}/torrents/field"}: {{body: `{"field":"magnet_uri","hashes":["` + stubHashA + `"]}`}},
}

func TestMCPReadOperationGivesNoPlantedSecret(t *testing.T) {
	rig := newSecretsRig(t)
	allKey := rig.key(t, models.AllPermissions()...)
	session := rig.mcpClient(t, allKey)

	status, seeds := rig.answer(t, routeKey{http.MethodGet, "/api/instances/{instanceID}/torrents/{hash}/webseeds"}, allKey, nil)
	require.Equal(t, http.StatusOK, status)
	require.Contains(t, seeds, rig.plantedValue(t, "web seed passkey"), "the API itself shows this key the passkey, so the answers below prove the hiding")
	status, magnets := rig.sendBody(t, http.MethodPost, "/api/instances/1/torrents/field", allKey, nil, walkSecretFieldRequests[routeKey{http.MethodPost, "/api/instances/{instanceID}/torrents/field"}][0].body)
	require.Equal(t, http.StatusOK, status)
	require.Contains(t, magnets, rig.plantedValue(t, "announce path key"), "the API itself shows this key the magnet with its passkey")

	ran := 0
	for _, entry := range storedCatalog(t) {
		if !isGeneralRead(entry) {
			continue
		}
		route := rig.routerRoute(t, entry)
		_, cannotAnswer := walkCannotAnswer[route]
		for i, request := range append([]walkRequest{walkRequests[route]}, walkSecretFieldRequests[route]...) {
			result := callTool(t, session, "read_operation", walkReadInput(t, entry, request))
			if cannotAnswer {
				assert.True(t, result.IsError, "%s answers now, so delete its row (%s) from walkCannotAnswer", entry.Key(), walkCannotAnswer[route])
			} else if assert.False(t, result.IsError, "%s (request %d): %s", entry.Key(), i, toolText(result)) {
				ran++
			}
			answer, err := json.Marshal(result)
			require.NoError(t, err)
			for _, secret := range rig.planted {
				assert.NotContains(t, string(answer), secret.value, "%s (request %d) gives the %s", entry.Key(), i, secret.name)
			}
		}
	}
	require.GreaterOrEqual(t, ran, 80)
}
