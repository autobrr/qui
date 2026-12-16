// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"context"
	"encoding/json/jsontext"
	"testing"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func argumentsAtTheTool(t *testing.T, s standIns, tool, arguments string) (string, *sdk.CallToolResult) {
	t.Helper()
	got := "not called"
	handler := s.middleware()(func(_ context.Context, _ string, req sdk.Request) (sdk.Result, error) {
		got = string(req.(*sdk.CallToolRequest).Params.Arguments)
		return &sdk.CallToolResult{}, nil
	})
	result, err := handler(t.Context(), "tools/call", &sdk.CallToolRequest{Params: &sdk.CallToolParamsRaw{Name: tool, Arguments: jsontext.Value(arguments)}})
	require.NoError(t, err)
	return got, result.(*sdk.CallToolResult)
}

func TestAStandInTurnsBackOnlyWhereAToolTakesAHash(t *testing.T) {
	s := testStandIns(1)
	v1, v2 := standInOf(t, s, testHashV1), standInOf(t, s, testHashV2)
	history := `{"operation":"GET /instances/{instanceID}/transfer-history","query":`
	text := func(value string) string {
		quoted, err := jsontext.AppendQuote(nil, value)
		require.NoError(t, err)
		return string(quoted)
	}

	for _, tc := range []struct {
		name, tool, arguments, want string
	}{
		{
			"the hash parameters of an Operation", "write_operation",
			`{"path":{"hash":"` + v1 + `"},"query":{"hashes":"` + v1 + `|` + v2 + `","excludeHashes":"` + v1 + `, ` + v2 + `"},"body":{"infoHash":"` + v1 + `","target_hashes":["` + v2 + `"],"selections":[{"guid":"` + v2 + `"}]}}`,
			`{"path":{"hash":"` + testHashV1 + `"},"query":{"hashes":"` + testHashV1 + `|` + testHashV2 + `","excludeHashes":"` + testHashV1 + `, ` + testHashV2 + `"},"body":{"infoHash":"` + testHashV1 + `","target_hashes":["` + testHashV2 + `"],"selections":[{"guid":"` + testHashV2 + `"}]}}`,
		},
		{"a torrent group in transfer history", "read_operation",
			history + `{"groupBy":"torrent","groupOf":"torrent","group":"` + v1 + `"}}`,
			history + `{"groupBy":"torrent","groupOf":"torrent","group":"` + testHashV1 + `"}}`},
		{"the text of a log search stays the stand-in", readLogsName, `{"text":"` + v1 + `"}`, `{"text":"` + v1 + `"}`},
		{"the prefix in other text passes", "search_operations", `{"words":"qui-rig and qui-"}`, `{"words":"qui-rig and qui-"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, result := argumentsAtTheTool(t, s, tc.tool, tc.arguments)
			require.False(t, result.IsError, "%v", result.Content)
			require.JSONEq(t, tc.want, got)
		})
	}

	for _, tc := range []struct {
		name, tool, arguments, refusal string
	}{
		{"a category in transfer history", "read_operation", history + `{"groupBy":"category","group":"` + v1 + `"}}`, "takes no torrent hash"},
		{"torrents within a category", "read_operation", history + `{"groupBy":"torrent","groupOf":"category","group":"` + v1 + `"}}`, "takes no torrent hash"},
		{"a group on another read", "read_operation", `{"operation":"GET /instances/{instanceID}/transfer-history/library","query":{"groupBy":"torrent","group":"` + v1 + `"}}`, "takes no torrent hash"},
		{"two torrents in one group", "read_operation", history + `{"groupBy":"torrent","group":"` + v1 + `,` + v2 + `"}}`, "takes no torrent hash"},
		{"a stand-in from before a restart", "get_torrent", `{"hash":"` + standInOf(t, standInSecret("another run of qui").forKey(&models.APIKey{ID: 1}), testHashV1) + `"}`, "search for the torrent again"},
		{"a cut link before a comma", readLogsName, `{"text":"https://tracker.example.invalid/..., please"}`, "is a link that qui cut"},
		{"two stand-ins with nothing between them", "get_torrent", `{"hash":"` + v1 + v1 + `"}`, "joined to it"},
		{"a stand-in in a link", "add_torrent", `{"links":["https://files.example.invalid/log?hash=` + v1 + `"]}`, "is a link with a torrent hash of qui in it"},
		{"a stand-in in the name of an argument that ends in hash", "write_operation", `{"body":{"` + v1 + `hash":1}}`, "takes no torrent hash"},
		{"a stand-in under a hash name in a rule", saveAutomationName, `{"rule":{"conditions":{"tag":{"hash":"` + v1 + `"}}}}`, "takes no torrent hash"},
		{"a stand-in as a constant of an Expression filter", searchTorrentsName, `{"filter":{"expression":` + text(`Hash == "`+v1+`"`) + `}}`, "the argument /filter/expression holds " + v1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, result := argumentsAtTheTool(t, s, tc.tool, tc.arguments)
			require.True(t, result.IsError)
			require.Equal(t, "not called", got)
			refusal := result.Content[0].(*sdk.TextContent).Text
			require.Contains(t, refusal, tc.refusal)
			require.NotContains(t, refusal, testHashV1)
			require.NotContains(t, refusal, testHashV2)
		})
	}
}
