// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"maps"
	"regexp"
	"slices"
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

func TestMCPRefusesAStandInOrALinkThatNoToolTakes(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0")
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))
	own := standInFor(t, session, listHashMovie)

	result := callTool(t, session, "add_torrent", `{"instance_id":1,"links":["magnet:?xt=urn:btih:`+own+`"]}`)
	require.True(t, result.IsError, toolText(result))
	require.Contains(t, toolText(result), "is a link with a torrent hash of qui in it")
	require.NotContains(t, toolText(result), listHashMovie)
	require.Empty(t, rig.writes.list())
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
}
