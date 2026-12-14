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
	marked := s.markedLink("https://rss.example.invalid#0a1b2c3d")
	text := func(value string) string {
		quoted, err := jsontext.AppendQuote(nil, value)
		require.NoError(t, err)
		return string(quoted)
	}

	for _, tc := range []struct {
		name, tool, arguments, want string
	}{
		{"the hash of one torrent", "get_torrent", `{"hash":"` + v1 + `"}`, `{"hash":"` + testHashV1 + `"}`},
		{"a list of hashes", changeTorrentsName, `{"hashes":["` + v1 + `","` + v2 + `"]}`, `{"hashes":["` + testHashV1 + `","` + testHashV2 + `"]}`},
		{
			"the hash parameters of an Operation", "write_operation",
			`{"path":{"hash":"` + v1 + `"},"query":{"hashes":"` + v1 + `|` + v2 + `","excludeHashes":"` + v1 + `, ` + v2 + `"},"body":{"infoHash":"` + v1 + `","target_hashes":["` + v2 + `"],"selections":[{"guid":"` + v2 + `"}]}}`,
			`{"path":{"hash":"` + testHashV1 + `"},"query":{"hashes":"` + testHashV1 + `|` + testHashV2 + `","excludeHashes":"` + testHashV1 + `, ` + testHashV2 + `"},"body":{"infoHash":"` + testHashV1 + `","target_hashes":["` + testHashV2 + `"],"selections":[{"guid":"` + testHashV2 + `"}]}}`,
		},
		{"the text of a torrent filter", searchTorrentsName, `{"filter":{"text":"` + v1 + ` -sample"}}`, `{"filter":{"text":"` + testHashV1 + ` -sample"}}`},
		{
			"each string constant of an Expression filter", summarizeTorrentsName,
			`{"filter":{"expression":` + text("Name != \"\u00e9\" && Hash == \""+v1+"\" || InfohashV2 in ['"+v2+"', `"+v2+"`]") + `}}`,
			`{"filter":{"expression":` + text("Name != \"\u00e9\" && Hash == \""+testHashV1+"\" || InfohashV2 in [\""+testHashV2+"\", \""+testHashV2+"\"]") + `}}`,
		},
		{
			"the value of a condition of a rule", previewAutomationName,
			`{"rule":{"conditions":{"delete":{"condition":{"conditions":[{"field":"HASH","operator":"EQUAL","value":"` + v1 + `"}]}}}}}`,
			`{"rule":{"conditions":{"delete":{"condition":{"conditions":[{"field":"HASH","operator":"EQUAL","value":"` + testHashV1 + `"}]}}}}}`,
		},
		{"the text of a log search stays the stand-in", readLogsName, `{"text":"` + v1 + `"}`, `{"text":"` + v1 + `"}`},
		{"an info hash from the user passes", "add_torrent", `{"links":["magnet:?xt=urn:btih:` + testHashV1 + `"]}`, `{"links":["magnet:?xt=urn:btih:` + testHashV1 + `"]}`},
		{"the prefix in other text passes", "search_operations", `{"words":"qui-rig and qui-"}`, `{"words":"qui-rig and qui-"}`},
		{"a link from the user passes", "add_torrent", `{"links":["https://tracker.example.invalid/t/345"]}`, `{"links":["https://tracker.example.invalid/t/345"]}`},
		{"a marked Stand-in of a link stays as it is", "write_operation", `{"body":{"rule":{"affectedFeeds":["` + marked + `"]}}}`, `{"body":{"rule":{"affectedFeeds":["` + marked + `"]}}}`},
		{"an Expression filter that qui cannot read stays as it is", searchTorrentsName, `{"filter":{"expression":"Hash == \"` + v1 + `"}}`, `{"filter":{"expression":"Hash == \"` + v1 + `"}}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, result := argumentsAtTheTool(t, s, tc.tool, tc.arguments)
			require.False(t, result.IsError, "%v", result.Content)
			require.JSONEq(t, tc.want, got)
		})
	}

	stale := standInOf(t, testStandIns(2), testHashV1)
	for _, tc := range []struct {
		name, tool, arguments, refusal string
	}{
		{"a stand-in of another API key", "get_torrent", `{"hash":"` + stale + `"}`, "search for the torrent again"},
		{"a stand-in of another API key where no hash goes", "add_torrent", `{"category":"` + stale + `"}`, "search for the torrent again"},
		{"a stand-in from before a restart", "get_torrent", `{"hash":"` + standInOf(t, standInSecret("another run of qui").forKey(&models.APIKey{ID: 1}), testHashV2) + `"}`, "search for the torrent again"},
		{"a stand-in with a changed letter", "get_torrent", `{"hash":"` + changedLastLetter(v1) + `"}`, "search for the torrent again"},
		{"a cut link", "add_torrent", `{"links":["add https://tracker.example.invalid/... please"]}`, "https://tracker.example.invalid/... is a link that qui cut"},
		{"a cut link before a comma", readLogsName, `{"text":"https://tracker.example.invalid/..., please"}`, "is a link that qui cut"},
		{"a digit before the stand-in", "get_torrent", `{"hash":"0` + v1 + `"}`, "joined to it"},
		{"a letter after the stand-in", "get_torrent", `{"hash":"` + v1 + `a"}`, "joined to it"},
		{"two stand-ins with nothing between them", "get_torrent", `{"hash":"` + v1 + v1 + `"}`, "joined to it"},
		{"a stand-in after a multihash prefix", "get_torrent", `{"hash":"urn:btmh:1220` + v2 + `"}`, "joined to it"},
		{"a stand-in in a link", "add_torrent", `{"links":["https://files.example.invalid/log?hash=` + v1 + `"]}`, "is a link with a torrent hash of qui in it"},
		{"a stand-in after a quote in a link", "add_torrent", `{"links":["https://files.example.invalid/a'` + v1 + `"]}`, "is a link with a torrent hash of qui in it"},
		{"a stand-in in a magnet link", "add_torrent", `{"links":["MAGNET:?dn='&xt=urn:btih:` + v1 + `&tr=http://files.example.invalid/announce"]}`, "is a link with a torrent hash of qui in it"},
		{"a stand-in as the name of an argument", "write_operation", `{"body":{"` + v1 + `":1}}`, "takes no torrent hash"},
		{"a stand-in as a tag", changeTorrentsName, `{"hashes":["` + v1 + `"],"options":{"tags":"` + v1 + `"}}`, "the argument /options/tags holds " + v1},
		{"a stand-in in a list in a list of hashes", changeTorrentsName, `{"hashes":[["` + v1 + `"]]}`, "takes no torrent hash"},
		{"a stand-in as the query of a search on the indexers", "run_operation", `{"body":{"query":"` + v1 + `"}}`, "takes no torrent hash"},
		{"a stand-in as the search of an Operation", "read_operation", `{"query":{"search":"` + v1 + `"}}`, "takes no torrent hash"},
		{"a stand-in in the filters of an Operation", "read_operation", `{"query":{"filters":` + text(`{"expr":"Hash == \"`+v1+`\""}`) + `}}`, "takes no torrent hash"},
		{"a stand-in in the path template of a rule", dryRunAutomationName, `{"rule":{"conditions":{"move":{"path":` + text(`/data/{{slice "`+v1+`" 0 20}}`) + `}}}}`, "takes no torrent hash"},
		{"a stand-in as a tag of a rule", saveAutomationName, `{"rule":{"conditions":{"tag":{"tags":["` + v1 + `"]}}}}`, "takes no torrent hash"},
		{"a stand-in under a hash name in a rule", saveAutomationName, `{"rule":{"conditions":{"tag":{"hash":"` + v1 + `"}}}}`, "takes no torrent hash"},
		{"a value outside the conditions of a rule", saveAutomationName, `{"rule":{"name":{"value":"` + v1 + `"}}}`, "takes no torrent hash"},
		{"a stand-in inside a longer constant of an Expression filter", searchTorrentsName, `{"filter":{"expression":` + text(`Name contains "x `+v1+`"`) + `}}`, "with other text around it"},
		{"a stand-in with no quotes in an Expression filter", searchTorrentsName, `{"filter":{"expression":"Hash == ` + v1 + `"}}`, "with other text around it"},
		{"a stand-in between two constants of an Expression filter", searchTorrentsName, `{"filter":{"expression":` + text(`"x"`+v1+`"y" == Name`) + `}}`, "with other text around it"},
		{"a stand-in in a bytes constant of an Expression filter", searchTorrentsName, `{"filter":{"expression":` + text(`b"`+v1+`" == Name`) + `}}`, "with other text around it"},
		{"a stand-in in a comment of an Expression filter", searchTorrentsName, `{"filter":{"expression":` + text(`Ratio > 1 /* `+v1+` */`) + `}}`, "with other text around it"},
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
