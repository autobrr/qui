// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"context"
	"encoding/json/jsontext"
	"errors"
	"fmt"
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

func TestHideTextPutsAStandInForEachInfohash(t *testing.T) {
	s := testStandIns(1)
	v1, v2 := standInOf(t, s, testHashV1), standInOf(t, s, testHashV2)
	require.Len(t, v1, len(standInPrefix)+v1StandInSize)
	require.Len(t, v2, len(standInPrefix)+v2StandInSize)

	for _, tc := range []struct {
		name, text, want string
	}{
		{"two hashes", testHashV1 + "," + testHashV2, v1 + "," + v2},
		{"a hash right after a percent sign", "100%" + testHashV1, "100%" + v1},
		{"an escaped v2 multihash", "urn%3Abtmh%3A1220" + testHashV2, "urn%3Abtmh%3A1220" + v2},
		{"39 hex characters are no hash", testHashV1[1:], testHashV1[1:]},
		{"a percent sign and 41 hex characters", "%" + testHashV1 + "0", "%" + hiddenHexRun},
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
		{"a fragment", "https://tracker.example.invalid#345", "https://tracker.example.invalid/..."},
		{"a user and a password", "https://user:pw@qbit.example.invalid:8080", "https://qbit.example.invalid:8080/..."},
		{"two links", "https://one.example.invalid/a https://two.example.invalid/b", "https://one.example.invalid/... https://two.example.invalid/..."},
		{"an apostrophe in the path", "https://tracker.example.invalid/a'b?key=345", "https://tracker.example.invalid/..."},
		{"only a host stays whole", "https://tracker.example.invalid", "https://tracker.example.invalid"},
		{"a host and a slash stay whole", "https://tracker.example.invalid/", "https://tracker.example.invalid/"},
		{"a colon ends the text", "see:", "see:"},
		{
			"schemes of the first and the last letters and digits",
			"a0://one.example.invalid/x z9://two.example.invalid/x A://three.example.invalid/x Z://four.example.invalid/x",
			"a0://one.example.invalid/... z9://two.example.invalid/... A://three.example.invalid/... Z://four.example.invalid/...",
		},
		{"no scheme is no link", "see ://nothing/here", "see ://nothing/here"},
		{"a link after a stray separator", "-://x http:://y https://tracker.example.invalid/t/345", "-://x http:://y https://tracker.example.invalid/..."},
		{"escaped slashes", `https:\/\/tracker.example.invalid\/torrents.php?id=12`, "https://tracker.example.invalid/..."},
		{"inside JSON in a string", `{\"url\":\"https://tracker.example.invalid/t/345\",\"id\":1}`, `{\"url\":\"https://tracker.example.invalid/...\",\"id\":1}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, s.hideText(tc.text))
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
		}, nil), `{"hash":"`+v1+`","hashes":["`+v1+`"]}`)
		require.NoError(t, err)
		require.JSONEq(t, `{"hash":"`+testHashV1+`","hashes":["`+testHashV1+`"]}`, got)
		require.JSONEq(t, `{"hash":"`+v1+`"}`, text(result))
		require.JSONEq(t, `{"hash":"`+v1+`","comment":""}`, string(result.StructuredContent.(jsontext.Value)))
	})

	t.Run("a call with no arguments reaches the tool", func(t *testing.T) {
		result, err := call(answer(&sdk.CallToolResult{}, nil), "")
		require.NoError(t, err)
		require.False(t, result.IsError)
		require.Empty(t, got)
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

func TestALinkStandInGetsAMarkThatOnlyThisQuiTurnsBack(t *testing.T) {
	s, other := testStandIns(1), testStandIns(2)
	plain := "https://rss.example.invalid#0a1b2c3d"
	marked := s.hideText(plain)
	require.Regexp(t, `^https://rss\.example\.invalid#qui-[a-z2-7]{7}$`, marked)
	require.NotEqual(t, marked, other.hideText(plain), "another API key gets another mark")
	require.Equal(t, marked, s.hideText(marked), "a mark stays as it is when qui hides the text twice")

	require.Equal(t, plain, s.unmarkedLink(marked))
	require.NotEqual(t, plain, other.unmarkedLink(marked), "another API key turns the mark into another Stand-in")
	for _, sent := range []string{"refresh " + marked + " now", plain, "https://rss.example.invalid/feed#qui-abcdefg", "Show"} {
		require.Equal(t, sent, s.unmarkedLink(sent), "only a text that is one marked Stand-in turns back")
	}

	marks := map[string]bool{}
	for i := range uint32(4096) {
		plain := fmt.Sprintf("https://rss.example.invalid#%08x", i*0x9e3779b1)
		marked := s.hideText(plain)
		require.NotContains(t, marked, plain[len(plain)-8:])
		require.False(t, marks[marked], "two Stand-ins get the mark %s", marked)
		marks[marked] = true
		require.Equal(t, plain, s.unmarkedLink(marked))
	}
}
