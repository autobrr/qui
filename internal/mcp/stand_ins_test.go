// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"context"
	"encoding/json/jsontext"
	"errors"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/jsonrpc"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/pkg/infohash"
)

const (
	testHashV1 = "abcdef0123456789abcdef0123456789abcdef01"
	testHashV2 = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"
)

func testStandIns(keyID int) standIns {
	return standInSecret("a fixed secret for the tests").forKey(&models.APIKey{ID: keyID})
}

func standInOf(t *testing.T, s standIns, hash string) string {
	t.Helper()
	parsed, err := infohash.Parse(hash)
	require.NoError(t, err)
	return s.of(parsed)
}

func changedLastLetter(standIn string) string {
	last := byte('a')
	if standIn[len(standIn)-1] == last {
		last = 'b'
	}
	return standIn[:len(standIn)-1] + string(last)
}

func TestHideTextPutsAStandInForEachInfohash(t *testing.T) {
	s := testStandIns(1)
	v1, v2 := standInOf(t, s, testHashV1), standInOf(t, s, testHashV2)
	require.Len(t, v1, len(standInPrefix)+v1StandInSize)
	require.Len(t, v2, len(standInPrefix)+v2StandInSize)

	for _, tc := range []struct {
		name, text, want string
	}{
		{"a v1 hash alone", testHashV1, v1},
		{"a v2 hash alone", testHashV2, v2},
		{"upper case is the same torrent", strings.ToUpper(testHashV1), v1},
		{"inside a sentence", "torrent " + testHashV1 + " not found", "torrent " + v1 + " not found"},
		{"a file name", "/backups/" + testHashV1 + ".torrent", "/backups/" + v1 + ".torrent"},
		{"two hashes", testHashV1 + "," + testHashV2, v1 + "," + v2},
		{"a magnet link", "magnet:?xt=urn:btih:" + testHashV1 + "&dn=Show", "magnet:?xt=urn:btih:" + v1 + "&dn=Show"},
		{"an escaped magnet link", "magnet:?xt=urn%3Abtih%3A" + testHashV1 + "&dn=Show", "magnet:?xt=urn%3Abtih%3A" + v1 + "&dn=Show"},
		{"a hash right after a percent sign", "100%" + testHashV1, "100%" + v1},
		{"a v2 multihash", "urn:btmh:1220" + testHashV2, "urn:btmh:1220" + v2},
		{"an escaped v2 multihash", "urn%3Abtmh%3A1220" + testHashV2, "urn%3Abtmh%3A1220" + v2},
		{"39 hex characters are no hash", testHashV1[1:], testHashV1[1:]},
		{"41 hex characters are no hash", testHashV1 + "0", testHashV1 + "0"},
		{"a hash glued to other letters", "hash" + testHashV1 + "x", "hash" + v1 + "x"},
		{"a multihash prefix and 63 hex characters", multihashV2 + testHashV2[1:], multihashV2 + testHashV2[1:]},
		{"a percent sign and 41 hex characters", "%" + testHashV1 + "0", "%" + testHashV1 + "0"},
		{"a percent escape and two more characters", "%3A" + testHashV1 + "00", "%3A" + testHashV1 + "00"},
		{"a word of 40 other letters", strings.Repeat("z", 40), strings.Repeat("z", 40)},
		{"text with no hash", "Show.S01.1080p", "Show.S01.1080p"},
		{"a stand-in stays as it is", v1, v1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, s.hideText(tc.text))
		})
	}
}

func TestHideTextCutsEachLinkAfterItsHost(t *testing.T) {
	s := testStandIns(1)
	for _, tc := range []struct {
		name, text, want string
	}{
		{"a torrent page", "https://tracker.example.invalid/torrents.php?id=12&torrentid=345", "https://tracker.example.invalid/..."},
		{"a path", "http://tracker.example.invalid:8080/t/345", "http://tracker.example.invalid:8080/..."},
		{"a fragment", "https://tracker.example.invalid#345", "https://tracker.example.invalid/..."},
		{"a user and a password", "https://user:pw@qbit.example.invalid:8080", "https://qbit.example.invalid:8080/..."},
		{"another scheme", "ntfy://ntfy.example.invalid/topic", "ntfy://ntfy.example.invalid/..."},
		{"inside a sentence", `Get "https://tracker.example.invalid/dl/1?id=2": EOF`, `Get "https://tracker.example.invalid/...": EOF`},
		{"two links", "https://one.example.invalid/a https://two.example.invalid/b", "https://one.example.invalid/... https://two.example.invalid/..."},
		{"a link after a key", "url=https://one.example.invalid/a", "url=https://one.example.invalid/..."},
		{"a hash in the path goes with the path", "https://tracker.example.invalid/t/" + testHashV1, "https://tracker.example.invalid/..."},
		{"only a host stays whole", "https://tracker.example.invalid", "https://tracker.example.invalid"},
		{"a host and a slash stay whole", "https://tracker.example.invalid/", "https://tracker.example.invalid/"},
		{"a Stand-in of a link stays whole", "https://rss.example.invalid#0a1b2c3d", "https://rss.example.invalid#0a1b2c3d"},
		{"no scheme is no link", "see ://nothing/here", "see ://nothing/here"},
		{"a link after a stray separator", "-://x http:://y https://tracker.example.invalid/t/345", "-://x http:://y https://tracker.example.invalid/..."},
		{"escaped slashes", `https:\/\/tracker.example.invalid\/torrents.php?id=12`, "https://tracker.example.invalid/..."},
		{"a backslash for a slash", `https://tracker.example.invalid\torrents.php?id=12`, "https://tracker.example.invalid/..."},
		{"inside JSON in a string", `{\"url\":\"https://tracker.example.invalid/t/345\",\"id\":1}`, `{\"url\":\"https://tracker.example.invalid/...\",\"id\":1}`},
		{"a cut link stays as it is", "https://tracker.example.invalid/...", "https://tracker.example.invalid/..."},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, s.hideText(tc.text))
		})
	}
}

func TestRestoreTextGivesTheInfohashBack(t *testing.T) {
	s := testStandIns(1)
	v1, v2 := standInOf(t, s, testHashV1), standInOf(t, s, testHashV2)

	for _, tc := range []struct {
		name, text, want string
	}{
		{"a v1 stand-in", v1, testHashV1},
		{"a v2 stand-in", v2, testHashV2},
		{"inside an Expression filter", `Hash == "` + v1 + `" || Hash == "` + v2 + `"`, `Hash == "` + testHashV1 + `" || Hash == "` + testHashV2 + `"`},
		{"in a path", "/torrents/" + v1 + "/files", "/torrents/" + testHashV1 + "/files"},
		{"two stand-ins in a list", v1 + "|" + v2, testHashV1 + "|" + testHashV2},
		{"an info hash from the user passes", testHashV1, testHashV1},
		{"the prefix in other text passes", "qui-rig and qui-", "qui-rig and qui-"},
		{"a link from the user passes", "https://tracker.example.invalid/t/345", "https://tracker.example.invalid/t/345"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := s.restoreText(tc.text)
			require.NoError(t, err)
			require.Equal(t, tc.want, got)
		})
	}

	for _, tc := range []struct {
		name, text, refusal string
	}{
		{"a stand-in of another API key", standInOf(t, testStandIns(2), testHashV1), "search for the torrent again"},
		{"a stand-in from before a restart", standInOf(t, standInSecret("another run of qui").forKey(&models.APIKey{ID: 1}), testHashV2), "search for the torrent again"},
		{"a stand-in with a changed letter", changedLastLetter(v1), "search for the torrent again"},
		{"a cut link", "add https://tracker.example.invalid/... please", "https://tracker.example.invalid/... is a link that qui cut"},
		{"a cut link before a comma", "https://tracker.example.invalid/..., please", "is a link that qui cut"},
		{"a digit before the stand-in", "0" + v1, "joined to it"},
		{"a letter after the stand-in", v1 + "a", "joined to it"},
		{"two stand-ins with nothing between them", v1 + v1, "joined to it"},
		{"a stand-in after a multihash prefix", "urn:btmh:1220" + v2, "joined to it"},
		{"a stand-in in a link", "https://files.example.invalid/log?hash=" + v1, "is a link with a torrent hash of qui in it"},
		{"a stand-in in a link with escaped slashes", `https:\/\/files.example.invalid\/` + v1, "is a link with a torrent hash of qui in it"},
		{"a stand-in in a magnet link", "add MAGNET:?xt=urn:btih:" + v1 + "&dn=Show", "is a link with a torrent hash of qui in it"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := s.restoreText(tc.text)
			require.ErrorContains(t, err, tc.refusal)
			require.NotContains(t, err.Error(), testHashV1)
			require.NotContains(t, err.Error(), testHashV2)
		})
	}
}

func TestStandInsDifferByAPIKeyAndByRun(t *testing.T) {
	first := standInOf(t, testStandIns(1), testHashV1)
	require.Equal(t, first, standInOf(t, testStandIns(1), testHashV1))
	require.NotEqual(t, first, standInOf(t, testStandIns(2), testHashV1))
	require.NotEqual(t, first, standInOf(t, newStandInSecret().forKey(&models.APIKey{ID: 1}), testHashV1))
	oneRun, nextRun := newStandInSecret().forKey(nil), newStandInSecret().forKey(nil)
	require.NotEqual(t, standInOf(t, oneRun, testHashV1), standInOf(t, nextRun, testHashV1))
	require.NotContains(t, first, testHashV1[:8])
}

func TestHideJSONHidesNamesValuesAndComments(t *testing.T) {
	s := testStandIns(1)
	v1 := standInOf(t, s, testHashV1)
	answer := `{"` + testHashV1 + `":{"hash":"` + strings.ToUpper(testHashV1) + `","comment":"https://tracker.example.invalid/torrents.php?id=12",` +
		`"Comment":"group 12, torrent 345","comments":3,"size":12345678901234567890,"ratio":1.50,"private":true,"none":null,` +
		`"comment":{"comment":7},"links":["https://tracker.example.invalid/t/345","a \"quoted\" name"]}}`
	want := `{"` + v1 + `":{"hash":"` + v1 + `","comment":"",` +
		`"Comment":"","comments":3,"size":12345678901234567890,"ratio":1.50,"private":true,"none":null,` +
		`"comment":{"comment":7},"links":["https://tracker.example.invalid/...","a \"quoted\" name"]}}`

	got, err := s.hideJSON([]byte(answer))
	require.NoError(t, err)
	require.Equal(t, want, string(got))

	require.Equal(t, want, s.hideAnswer(answer))
	require.Equal(t, "no torrent "+v1, s.hideAnswer("no torrent "+testHashV1), "text that is no JSON is hidden as text")
	for _, text := range []string{"", " \n", "1 2", `["a"] ["b"]`, `{"a":1}` + "\n" + `{"b":2}`, `"` + testHashV1} {
		require.Equal(t, strings.ReplaceAll(text, testHashV1, v1), s.hideAnswer(text), "text that is not one JSON value keeps its form")
	}
}

type otherContent struct {
	sdk.Content
}

func TestMiddlewareRestoresArgumentsAndHidesEachAnswer(t *testing.T) {
	s := testStandIns(1)
	v1 := standInOf(t, s, testHashV1)
	var got string
	answer := func(result sdk.Result, err error) sdk.MethodHandler {
		return s.middleware()(func(_ context.Context, _ string, req sdk.Request) (sdk.Result, error) {
			got = string(req.(*sdk.CallToolRequest).Params.Arguments)
			return result, err
		})
	}
	call := func(handler sdk.MethodHandler, arguments string) (*sdk.CallToolResult, error) {
		got = "not called"
		result, err := handler(t.Context(), "tools/call", &sdk.CallToolRequest{Params: &sdk.CallToolParamsRaw{Name: "get_torrent", Arguments: jsontext.Value(arguments)}})
		answered, _ := result.(*sdk.CallToolResult)
		return answered, err
	}
	text := func(result *sdk.CallToolResult) string {
		return result.Content[0].(*sdk.TextContent).Text
	}

	t.Run("a stand-in reaches the tool as the info hash, and the info hash leaves as the stand-in", func(t *testing.T) {
		result, err := call(answer(&sdk.CallToolResult{
			Content:           []sdk.Content{&sdk.TextContent{Text: `{"hash":"` + testHashV1 + `"}`}},
			StructuredContent: jsontext.Value(`{"hash":"` + testHashV1 + `","comment":"group 12"}`),
		}, nil), `{"`+v1+`":["`+v1+`"]}`)
		require.NoError(t, err)
		require.JSONEq(t, `{"`+testHashV1+`":["`+testHashV1+`"]}`, got)
		require.JSONEq(t, `{"hash":"`+v1+`"}`, text(result))
		require.JSONEq(t, `{"hash":"`+v1+`","comment":""}`, string(result.StructuredContent.(jsontext.Value)))
	})

	t.Run("a refused argument never reaches the tool", func(t *testing.T) {
		for _, arguments := range []string{`{"hash":"` + standInOf(t, testStandIns(2), testHashV1) + `"}`, `{"links":["https://tracker.example.invalid/..."]}`, `{"hash":`} {
			result, err := call(answer(&sdk.CallToolResult{}, nil), arguments)
			require.NoError(t, err)
			require.True(t, result.IsError)
			require.NotEmpty(t, text(result))
			require.Equal(t, "not called", got)
		}
	})

	t.Run("an error leaves hidden", func(t *testing.T) {
		_, err := call(answer(nil, errors.New("no torrent "+testHashV1)), `{}`)
		require.EqualError(t, err, "no torrent "+v1)

		_, err = call(answer(nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: "no torrent " + testHashV1, Data: jsontext.Value(`{"hash":"` + testHashV1 + `"}`)}), `{}`)
		wire, isWire := errors.AsType[*jsonrpc.Error](err)
		require.True(t, isWire)
		require.Equal(t, int64(jsonrpc.CodeInvalidParams), wire.Code)
		require.Equal(t, "no torrent "+v1, wire.Message)
		require.JSONEq(t, `{"hash":"`+v1+`"}`, string(wire.Data))

		_, err = call(answer(nil, context.Canceled), `{}`)
		require.ErrorIs(t, err, context.Canceled)
	})

	t.Run("an answer that is no text does not leave", func(t *testing.T) {
		result, err := call(answer(&sdk.CallToolResult{Content: []sdk.Content{otherContent{}}}, nil), `{}`)
		require.ErrorContains(t, err, "get_torrent")
		require.Nil(t, result)

		result, err = call(answer(&sdk.ListToolsResult{}, nil), `{}`)
		require.ErrorContains(t, err, "get_torrent")
		require.Nil(t, result)
	})

	t.Run("another method passes untouched", func(t *testing.T) {
		listed := &sdk.ListToolsResult{}
		result, err := s.middleware()(func(context.Context, string, sdk.Request) (sdk.Result, error) { return listed, nil })(
			t.Context(), "tools/list", &sdk.ListToolsRequest{})
		require.NoError(t, err)
		require.Same(t, listed, result)
	})
}
