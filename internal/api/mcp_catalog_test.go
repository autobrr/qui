// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"bytes"
	"cmp"
	"encoding/json/v2"
	"flag"
	"fmt"
	"net/http"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"gopkg.in/yaml.v3"

	"github.com/autobrr/qui/internal/mcp"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/web/swagger"
)

var updateOperationCatalog = flag.Bool("update-operation-catalog", false, "rewrite internal/mcp/operations.json from a walk of the API router")

const (
	operationCatalogFile    = "../mcp/operations.json"
	operationCatalogCommand = "go test ./internal/api -count=1 -run TestOperationCatalogIsCurrent -update-operation-catalog"
)

func parsePermission(t *testing.T, refusal string) models.Permission {
	t.Helper()
	label, level, found := strings.Cut(strings.TrimSpace(strings.TrimPrefix(refusal, needsPermissionPrefix)), ": ")
	require.True(t, found, "refusal %q names no level", refusal)
	for _, info := range models.PermissionAreas {
		if info.Label == label {
			return models.Permission{Area: info.Area, Level: models.PermissionLevel(level)}
		}
	}
	t.Fatalf("refusal %q names no Permission area", refusal)
	return models.Permission{}
}

type probedRoute struct {
	method, route string
	permission    *models.Permission
	browserOnly   bool
	described     bool
	allInstances  bool
	answerTypes   []string
}

func documentedAnswerTypes(t *testing.T) map[routeKey][]string {
	t.Helper()
	spec, err := swagger.GetOpenAPISpec()
	require.NoError(t, err)
	return answerTypesOf(t, spec)
}

type documentedResponse struct {
	Ref     string               `yaml:"$ref"`
	Content map[string]yaml.Node `yaml:"content"`
}

func answerTypesOf(t *testing.T, spec []byte) map[routeKey][]string {
	t.Helper()
	var doc struct {
		Paths      map[string]map[string]yaml.Node `yaml:"paths"`
		Components struct {
			Responses map[string]documentedResponse `yaml:"responses"`
		} `yaml:"components"`
	}
	require.NoError(t, yaml.Unmarshal(spec, &doc))
	types := map[routeKey][]string{}
	for path, methods := range doc.Paths {
		normalized, ok := normalizeRoutePath(path)
		if !ok {
			continue
		}
		for method, node := range methods {
			if !isComparableMethod(strings.ToUpper(method)) {
				continue
			}
			var op struct {
				Responses map[string]documentedResponse `yaml:"responses"`
			}
			require.NoError(t, node.Decode(&op))
			for status, response := range op.Responses {
				if !strings.HasPrefix(status, "2") {
					continue
				}
				if name, ok := strings.CutPrefix(response.Ref, "#/components/responses/"); ok {
					shared, found := doc.Components.Responses[name]
					require.True(t, found, "%s %s refers to the response %s, which the API description does not hold", method, path, name)
					response = shared
				}
				for mediaType := range response.Content {
					route := routeKey{strings.ToUpper(method), normalized}
					types[route] = append(types[route], mediaType)
				}
			}
		}
	}
	return types
}

func probeRoutes(t *testing.T) []probedRoute {
	t.Helper()
	rig := newPermissionRig(t)
	key := rig.key(t)
	limited := newUsedAPIKey(t, rig.authDB, "limited", models.AllPermissions(), []int{1})
	documented := loadDocumentedRoutes(t)
	answerTypes := documentedAnswerTypes(t)
	var probed []probedRoute
	walkAPIRoutes(t, rig, func(route routeKey, path string) {
		if !isComparableMethod(route.Method) {
			return
		}
		probe := probedRoute{method: route.Method, route: strings.TrimSuffix(strings.TrimPrefix(route.Path, "/api"), "/")}
		if normalized, ok := normalizeRoutePath(route.Path); ok {
			_, probe.described = documented[routeKey{route.Method, normalized}]
			probe.answerTypes = answerTypes[routeKey{route.Method, normalized}]
		}
		_, open := openToEveryKey[route]
		status, body := rig.send(t, route.Method, path, key, nil)
		switch {
		case open:
		case status == http.StatusForbidden && body == browserOnlyBody:
			probe.browserOnly = true
		case status == http.StatusForbidden && strings.HasPrefix(body, needsPermissionPrefix):
			permission := parsePermission(t, body)
			probe.permission = &permission
			_, body = rig.send(t, route.Method, path, limited, nil)
			probe.allInstances = body == spansInstancesBody
		default:
			t.Errorf("%s %s states neither a Permission nor the Browser-only refusal: %d %q", route.Method, route.Path, status, body)
		}
		probed = append(probed, probe)
	})
	return probed
}

func classify(probed []probedRoute, reachLines []reachLine) (entries []mcp.CatalogEntry, problems []string) {
	lines := map[string]reachLine{}
	for _, line := range reachLines {
		if _, twice := lines[line.route]; twice {
			problems = append(problems, line.route+" has two Reach lines")
		}
		for _, tool := range line.tools {
			if !slices.Contains(plannedNamedTools, tool) {
				problems = append(problems, line.route+" names "+tool+", which is not a Named tool")
			}
		}
		lines[line.route] = line
	}
	used := map[string]bool{}
	for _, probe := range probed {
		entry := mcp.CatalogEntry{Method: probe.method, Route: probe.route, Permission: probe.permission, AllInstances: probe.allInstances}
		line, hasLine := lines[entry.Key()]
		used[entry.Key()] = hasLine
		switch {
		case probe.browserOnly:
			entry.Reach, entry.Reason = mcp.ReachOffLimits, reasonBrowserOnly
			switch {
			case hasLine && line.reach == mcp.ReachOffLimits:
				entry.Reason = line.reason
			case hasLine:
				problems = append(problems, entry.Key()+" is Browser-only, so it is Off limits")
			}
		case hasLine && line.reach == mcp.ReachNamedTool:
			entry.Reach, entry.Tools = mcp.ReachNamedTool, line.tools
		case !probe.described:
			entry.Reach, entry.Reason = mcp.ReachOffLimits, reasonNoDescription
			if hasLine && line.reach == mcp.ReachOffLimits {
				entry.Reason = line.reason
			}
		case hasLine:
			entry.Reach, entry.Reason = line.reach, line.reason
			if line.reach == mcp.ReachGeneral && probe.permission != nil && probe.permission.Level == models.LevelRead {
				problems = append(problems, entry.Key()+" only reads, so it is General with no line")
			}
		case probe.permission != nil && probe.permission.Level == models.LevelRead:
			entry.Reach = mcp.ReachGeneral
		default:
			problems = append(problems, fmt.Sprintf("%s needs a Reach line in reachLines (permission %v)", entry.Key(), probe.permission))
		}
		if other := slices.DeleteFunc(slices.Clone(probe.answerTypes), func(t string) bool { return t == "application/json" }); entry.Reach == mcp.ReachGeneral && len(other) > 0 {
			problems = append(problems, fmt.Sprintf("%s answers with %v, so it needs an Off limits line", entry.Key(), other))
		}
		if entry.Reach == mcp.ReachGeneral && entry.Permission == nil && entry.Method != http.MethodGet {
			problems = append(problems, entry.Key()+" needs no Permission, so it can be General only as a GET")
		}
		entries = append(entries, entry)
	}
	for _, line := range reachLines {
		if _, exists := used[line.route]; !exists {
			problems = append(problems, line.route+" has a Reach line but is not a route of qui")
		}
	}
	slices.SortFunc(entries, func(a, b mcp.CatalogEntry) int {
		return cmp.Or(cmp.Compare(a.Route, b.Route), cmp.Compare(a.Method, b.Method))
	})
	return entries, problems
}

func encodeCatalog(t *testing.T, entries []mcp.CatalogEntry) []byte {
	t.Helper()
	var out bytes.Buffer
	out.WriteString("[\n")
	for i, entry := range entries {
		line, err := json.Marshal(entry)
		require.NoError(t, err)
		out.Write(line)
		if i < len(entries)-1 {
			out.WriteString(",")
		}
		out.WriteString("\n")
	}
	out.WriteString("]\n")
	return out.Bytes()
}

func catalogKeys(raw []byte) (map[string]bool, error) {
	var entries []mcp.CatalogEntry
	if err := json.Unmarshal(raw, &entries); err != nil {
		return nil, err
	}
	keys := map[string]bool{}
	for _, entry := range entries {
		keys[entry.Key()] = true
	}
	return keys, nil
}

func TestOperationCatalogIsCurrent(t *testing.T) {
	entries, problems := classify(probeRoutes(t), reachLines)
	require.Empty(t, problems, "the Reach lines in mcp_catalog_reach_test.go do not fit the routes of qui")
	fresh := encodeCatalog(t, entries)
	if *updateOperationCatalog {
		require.NoError(t, os.WriteFile(operationCatalogFile, fresh, 0o600))
		return
	}
	stored, err := os.ReadFile(operationCatalogFile)
	require.NoError(t, err)
	if bytes.Equal(stored, fresh) {
		return
	}
	t.Fatal(staleCatalogMessage(stored, fresh))
}

func staleCatalogMessage(stored, fresh []byte) string {
	storedKeys, err := catalogKeys(stored)
	if err != nil {
		return fmt.Sprintf("internal/mcp/operations.json does not parse (%v). Write it again with:\n\n\t%s", err, operationCatalogCommand)
	}
	freshKeys, err := catalogKeys(fresh)
	if err != nil {
		return fmt.Sprintf("the walk wrote a catalog that does not parse: %v", err)
	}
	var added, removed []string
	for key := range freshKeys {
		if !storedKeys[key] {
			added = append(added, key)
		}
	}
	for key := range storedKeys {
		if !freshKeys[key] {
			removed = append(removed, key)
		}
	}
	slices.Sort(added)
	slices.Sort(removed)
	return fmt.Sprintf("internal/mcp/operations.json is out of date. Update it with:\n\n\t%s\n\nAdded Operations: %v\nRemoved Operations: %v\nOther changes are in a Permission or a Reach; the diff of the file shows them.",
		operationCatalogCommand, added, removed)
}
