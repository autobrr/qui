// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"maps"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

const (
	stubTorrentPage = "torrents.php?id=12&torrentid=345"
	stubCommentText = "group twelve"
	stubComment     = "https://tracker.example.invalid/" + stubTorrentPage + " " + stubCommentText
)

var (
	infohashShape  = regexp.MustCompile(`[0-9a-fA-F]{40}`)
	linkShape      = regexp.MustCompile("[A-Za-z][A-Za-z0-9+.-]*://[^\\s\"'<>`\\\\]*")
	linkToHostOnly = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9+.-]*://[^/?#@]*(/|/\.\.\.|#qui-[a-z2-7]{7})?$`)
)

func assertHiddenFromMCP(t *testing.T, tool, answer string) {
	t.Helper()
	assert.Empty(t, infohashShape.FindAllString(answer, -1), "%s gives an info hash", tool)
	assert.NotContains(t, answer, stubCommentText, "%s gives the torrent comment", tool)
	for _, link := range linkShape.FindAllString(answer, -1) {
		assert.Regexp(t, linkToHostOnly, link, "%s gives a link past its host", tool)
	}
}

func TestMCPStandInReachesQBittorrentAsTheInfohash(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0")
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))

	found := structured[torrentSearchAnswer](t, callTool(t, session, "search_torrents", `{"instance_id":1,"filter":{"text":"Film.Delta"}}`))
	require.Len(t, found.Torrents, 1)
	standIn := found.Torrents[0].Hash
	require.True(t, strings.HasPrefix(standIn, "qui-"), standIn)
	require.Equal(t, standIn, standInFor(t, session, listHashMovie), "one torrent keeps one stand-in for an API key")

	for _, tc := range []struct {
		name, filter string
	}{
		{"the search box", `{"text":"` + standIn + `"}`},
		{"an Expression filter", `{"expression":"Hash == \"` + standIn + `\""}`},
		{"the info hash that the user gave", `{"text":"` + listHashMovie + `"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			again := structured[torrentSearchAnswer](t, callTool(t, session, "search_torrents", `{"instance_id":1,"filter":`+tc.filter+`}`))
			require.Equal(t, []string{standIn}, rowHashes(again.Torrents))
		})
	}

	t.Run("a path parameter of a route", func(t *testing.T) {
		result := callTool(t, session, "get_torrent", `{"instance_id":1,"hash":"`+standIn+`","parts":["trackers"]}`)
		require.False(t, result.IsError, toolText(result))
		require.Contains(t, toolText(result), "https://one.example.invalid")
	})

	t.Run("a change", func(t *testing.T) {
		result := callTool(t, session, "change_torrents", `{"instance_id":1,"action":"pause","hashes":["`+standIn+`"]}`)
		require.False(t, result.IsError, toolText(result))
		writes := rig.writes.list()
		require.Len(t, writes, 1)
		require.Equal(t, "/api/v2/torrents/stop", writes[0].path)
		require.Equal(t, []string{listHashMovie}, sentHashes(writes[0]))
	})
}

func TestMCPRefusesAStandInOrALinkThatNoToolTakes(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0")
	write := models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}
	session, other := rig.mcpClient(t, rig.key(t, write)), rig.mcpClient(t, rig.key(t, write))
	own, foreign := standInFor(t, session, listHashMovie), standInFor(t, other, listHashMovie)
	require.NotEqual(t, own, foreign)

	for _, tc := range []struct {
		name, tool, input, refusal string
	}{
		{"a stand-in of another API key", "change_torrents", `{"instance_id":1,"action":"pause","hashes":["` + foreign + `"]}`, "search for the torrent again"},
		{"a cut link", "add_torrent", `{"instance_id":1,"links":["https://tracker.example.invalid/..."]}`, "is a link that qui cut"},
		{"a digit joined to a stand-in", "change_torrents", `{"instance_id":1,"action":"pause","hashes":["0` + own + `"]}`, "joined to it"},
		{"a letter joined to a stand-in", "change_torrents", `{"instance_id":1,"action":"pause","hashes":["` + own + `a"]}`, "joined to it"},
		{"a stand-in in a link", "add_torrent", `{"instance_id":1,"links":["https://files.example.invalid/` + own + `"]}`, "is a link with a torrent hash of qui in it"},
		{"a stand-in in a magnet link", "add_torrent", `{"instance_id":1,"links":["magnet:?xt=urn:btih:` + own + `"]}`, "is a link with a torrent hash of qui in it"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			result := callTool(t, session, tc.tool, tc.input)
			require.True(t, result.IsError, toolText(result))
			require.Contains(t, toolText(result), tc.refusal)
			require.NotContains(t, toolText(result), listHashMovie)
			require.Empty(t, rig.writes.list())
		})
	}
}

func TestMCPOperationFindsAnRSSItemByItsMarkedStandIn(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))
	const origin = "https://rss.example.invalid"
	feed := origin + "/rss/" + rig.plantedValue(t, "RSS feed name key") + "/feed.xml"
	folder := origin + "/folder?key=" + rig.plantedValue(t, "RSS folder name key")
	inFolder := origin + "/rss/" + rig.plantedValue(t, "RSS folder feed key") + "/feed.xml"
	marked := regexp.MustCompile(`^https://rss\.example\.invalid#qui-[a-z2-7]{7}$`)
	markedNames := func(items map[string]jsontext.Value) []string {
		return slices.DeleteFunc(slices.Sorted(maps.Keys(items)), func(name string) bool { return !marked.MatchString(name) })
	}
	sentPaths := func(endpoint, field string) []string {
		var paths []string
		for _, write := range rig.stubRSSWrites() {
			if write.endpoint == endpoint {
				paths = append(paths, write.form.Get(field))
			}
		}
		return paths
	}
	refresh := func(path string) *mcp.CallToolResult {
		body, err := json.Marshal(map[string]string{"itemPath": path})
		require.NoError(t, err)
		return callTool(t, session, "run_operation", `{"operation":"POST /instances/{instanceID}/rss/items/refresh","path":{"instanceID":1},"body":`+string(body)+`}`)
	}

	items := structured[struct {
		Answer map[string]jsontext.Value `json:"answer"`
	}](t, callTool(t, session, "read_operation", `{"operation":"GET /instances/{instanceID}/rss/items","path":{"instanceID":1}}`)).Answer
	names := markedNames(items)
	require.Len(t, names, 2, "the feed and the folder that a URL names come as marked Stand-ins")

	var nested string
	for _, name := range names {
		result := refresh(name)
		require.False(t, result.IsError, toolText(result))
		var children map[string]jsontext.Value
		if json.Unmarshal(items[name], &children) == nil && len(markedNames(children)) == 1 {
			nested = name + `\` + markedNames(children)[0]
		}
	}
	require.NotEmpty(t, nested, "the folder holds a feed that a URL names")
	result := refresh(nested)
	require.False(t, result.IsError, toolText(result))
	require.ElementsMatch(t, []string{feed, folder, folder + `\` + inFolder}, sentPaths("refreshItem", "itemPath"), "qBittorrent gets each full name")

	t.Run("a mark that qui did not give finds no item", func(t *testing.T) {
		result := refresh(origin + "#qui-aaaaaaa")
		require.True(t, result.IsError)
		require.Contains(t, toolText(result), "matches no RSS feed or folder")
		require.Len(t, sentPaths("refreshItem", "itemPath"), 3)
	})

	t.Run("a mark in a new name stays the text that the client sent", func(t *testing.T) {
		result := callTool(t, session, "write_operation", `{"operation":"POST /instances/{instanceID}/rss/folders","path":{"instanceID":1},"body":{"path":"`+names[0]+`"}}`)
		require.False(t, result.IsError, toolText(result))
		require.Equal(t, []string{names[0]}, sentPaths("addFolder", "path"))
	})
}
