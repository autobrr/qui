// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/mcp"
	"github.com/autobrr/qui/internal/models"
)

func probe(method, route string, level models.PermissionLevel, described bool) probedRoute {
	return probedRoute{method: method, route: route, described: described,
		permission: &models.Permission{Area: models.AreaTorrents, Level: level}}
}

func TestOperationCatalogReachRules(t *testing.T) {
	read := probe(http.MethodGet, "/instances/{instanceID}/thing", models.LevelRead, true)
	write := probe(http.MethodPut, "/instances/{instanceID}/thing", models.LevelWrite, true)
	undescribedWrite := probe(http.MethodPost, "/instances/{instanceID}/thing", models.LevelWrite, false)
	browserOnly := probedRoute{method: http.MethodPost, route: "/secret", browserOnly: true}
	file := probe(http.MethodGet, "/instances/{instanceID}/file", models.LevelRead, true)
	file.answerTypes = []string{"application/octet-stream"}

	for _, tc := range []struct {
		name         string
		probed       []probedRoute
		lines        []reachLine
		wantReach    mcp.Reach
		wantReason   string
		wantProblems []string
	}{
		{name: "a read is General with no line", probed: []probedRoute{read}, wantReach: mcp.ReachGeneral},
		{name: "a new write with no line fails", probed: []probedRoute{write},
			wantProblems: []string{"PUT /instances/{instanceID}/thing needs a Reach line in reachLines (permission Torrents: write)"}},
		{name: "a line for a route that does not exist fails", probed: []probedRoute{read},
			lines: []reachLine{general("DELETE /gone")}, wantReach: mcp.ReachGeneral,
			wantProblems: []string{"DELETE /gone has a Reach line but is not a route of qui"}},
		{name: "a Browser-only route is Off limits", probed: []probedRoute{browserOnly},
			wantReach: mcp.ReachOffLimits, wantReason: reasonBrowserOnly},
		{name: "an Off limits line gives a Browser-only route its own reason", probed: []probedRoute{browserOnly},
			lines: []reachLine{offLimits("POST /secret", reasonMCPSettings)}, wantReach: mcp.ReachOffLimits, wantReason: reasonMCPSettings},
		{name: "a Browser-only route with another Reach line fails", probed: []probedRoute{browserOnly},
			lines: []reachLine{general("POST /secret")}, wantReach: mcp.ReachOffLimits, wantReason: reasonBrowserOnly,
			wantProblems: []string{"POST /secret is Browser-only, so it is Off limits"}},
		{name: "a route with no API description is Off limits", probed: []probedRoute{undescribedWrite},
			wantReach: mcp.ReachOffLimits, wantReason: reasonNoDescription},
		{name: "a Named tool line wins over no API description", probed: []probedRoute{undescribedWrite},
			lines: []reachLine{named("POST /instances/{instanceID}/thing", "save_automation")}, wantReach: mcp.ReachNamedTool},
		{name: "a Named tool line names a planned tool", probed: []probedRoute{read},
			lines: []reachLine{named("GET /instances/{instanceID}/thing", "do_anything")}, wantReach: mcp.ReachNamedTool,
			wantProblems: []string{"GET /instances/{instanceID}/thing names do_anything, which is not a Named tool"}},
		{name: "a read that answers with a file needs an Off limits line", probed: []probedRoute{file}, wantReach: mcp.ReachGeneral,
			wantProblems: []string{"GET /instances/{instanceID}/file answers with [application/octet-stream], so it needs an Off limits line"}},
		{name: "an Off limits line gives its reason", probed: []probedRoute{file},
			lines: []reachLine{offLimits("GET /instances/{instanceID}/file", reasonFile)}, wantReach: mcp.ReachOffLimits, wantReason: reasonFile},
	} {
		t.Run(tc.name, func(t *testing.T) {
			entries, problems := classify(tc.probed, tc.lines)
			require.Equal(t, tc.wantProblems, problems)
			if tc.wantReach == "" {
				return
			}
			require.Len(t, entries, 1)
			require.Equal(t, tc.wantReach, entries[0].Reach)
			require.Equal(t, tc.wantReason, entries[0].Reason)
		})
	}
}

func TestOperationCatalogReadsTheMediaTypeOfAReferencedResponse(t *testing.T) {
	spec := []byte(`
paths:
  /api/files/{id}:
    get:
      responses:
        '200':
          $ref: '#/components/responses/File'
components:
  responses:
    File:
      description: A file
      content:
        application/octet-stream: {}
`)
	require.Equal(t, []string{"application/octet-stream"}, answerTypesOf(t, spec)[routeKey{http.MethodGet, "/api/files/{id}"}])
}

func TestStaleOperationCatalogNamesTheCommandAndTheChange(t *testing.T) {
	stored := encodeCatalog(t, []mcp.CatalogEntry{
		{Method: http.MethodGet, Route: "/kept", Reach: mcp.ReachGeneral},
		{Method: http.MethodGet, Route: "/gone", Reach: mcp.ReachGeneral},
	})
	fresh := encodeCatalog(t, []mcp.CatalogEntry{
		{Method: http.MethodGet, Route: "/kept", Reach: mcp.ReachGeneral},
		{Method: http.MethodPost, Route: "/new", Reach: mcp.ReachGeneral},
	})
	message := staleCatalogMessage(stored, fresh)
	require.Contains(t, message, operationCatalogCommand)
	require.Contains(t, message, "Added Operations: [POST /new]")
	require.Contains(t, message, "Removed Operations: [GET /gone]")
}
