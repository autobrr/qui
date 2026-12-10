// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"
	"gopkg.in/yaml.v3"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/web/swagger"
)

type changeTorrentsAnswer struct {
	Changed int `json:"changed"`
}

func sentHashes(write qbitWrite) []string {
	hashes := strings.Split(write.form.Get("hashes"), "|")
	slices.Sort(hashes)
	return hashes
}

func TestMCPChangeTorrentsPausesTheTorrentsThatItNames(t *testing.T) {
	for _, tc := range []struct {
		name   string
		target string
		want   []string
	}{
		{"a category filter", `"filter":{"categories":["tv"]}`, []string{listHashTV1, listHashTV2, listHashTV3}},
		{"a list of hashes", `"hashes":["` + strings.ToUpper(listHashTV2) + `","` + listHashMovie + `"]`, []string{listHashTV2, listHashMovie}},
		{"all", `"all":true`, []string{listHashTV1, listHashTV2, listHashTV3, listHashMovie, listHashOther}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rig := newTorrentListRig(t, "2.16.0")
			session := rig.mcpClient(t, newUsedAPIKey(t, rig.authDB, "claude desktop", []models.Permission{{Area: models.AreaTorrents, Level: models.LevelWrite}}, nil))

			var result changeTorrentsAnswer
			lines := changeLines(t, func() {
				answer := callTool(t, session, "change_torrents", `{"instance_id":1,"action":"pause",`+tc.target+`}`)
				require.False(t, answer.IsError, toolText(answer))
				result = structured[changeTorrentsAnswer](t, answer)
			})

			require.Equal(t, len(tc.want), result.Changed)
			writes := rig.writes.list()
			require.Len(t, writes, 1, "qBittorrent receives one stop request: %v", writes)
			require.Equal(t, "/api/v2/torrents/stop", writes[0].path)
			require.Equal(t, tc.want, sentHashes(writes[0]))
			require.Len(t, lines, 1)
			for _, field := range []string{`"level":"info"`, `"apiKey":"claude desktop"`, `"tool":"change_torrents"`, `"action":"pause"`, `"instance":"1"`, `"torrents":` + strconv.Itoa(len(tc.want))} {
				require.Contains(t, lines[0], field)
			}
		})
	}
}

func TestMCPChangeTorrentsRefusesACallThatQBittorrentMustNotReceive(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0")
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))

	for _, tc := range []struct {
		name, input, refusal string
	}{
		{"no hashes, no filter and no all", `{"instance_id":1,"action":"pause"}`, "name the torrents to change"},
		{"an empty filter", `{"instance_id":1,"action":"pause","filter":{}}`, "name the torrents to change"},
		{"a filter and all", `{"instance_id":1,"action":"pause","filter":{"categories":["tv"]},"all":true}`, "name the torrents one way only"},
		{"a word that is no info hash", `{"instance_id":1,"action":"pause","hashes":["Show.Alpha.S01"]}`, "is not an info hash"},
		{"a broken Expression filter", `{"instance_id":1,"action":"pause","filter":{"expression":"Ratio >"}}`, "the Expression filter does not compile"},
		{"tracker removal", `{"instance_id":1,"action":"removeTrackers","all":true,"options":{"trackerURLs":"` + listTrackerA + `"}}`, "change_torrents never removes trackers"},
		{"a share limit that removes torrents", `{"instance_id":1,"action":"setShareLimit","all":true,"options":{"ratioLimit":0,"shareLimitAction":"Remove"}}`, "change_torrents never sets a limit that can remove torrents"},
		{"a share limit that follows the global action", `{"instance_id":1,"action":"setShareLimit","all":true,"options":{"ratioLimit":2}}`, "give shareLimitAction Stop or EnableSuperSeeding"},
		{"a tracker edit", `{"instance_id":1,"action":"editTrackers","all":true,"options":{"trackerOldURL":"` + listTrackerA + `","trackerNewURL":"https://three.example.invalid/announce"}}`, "do this in qui"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			lines := changeLines(t, func() {
				result := callTool(t, session, "change_torrents", tc.input)
				require.True(t, result.IsError, toolText(result))
				require.Contains(t, toolText(result), tc.refusal)
			})
			require.Empty(t, lines)
			require.Empty(t, rig.writes.list())
		})
	}

	t.Run("the two deletes are no action of the tool", func(t *testing.T) {
		for _, action := range []string{"delete", "deleteWithFiles"} {
			result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "change_torrents", Arguments: jsontext.Value(`{"instance_id":1,"action":"` + action + `","all":true}`)})
			if err == nil {
				require.True(t, result.IsError, "%s ran: %s", action, toolText(result))
			}
		}
		require.Empty(t, rig.writes.list())
	})
}

func TestMCPChangeTorrentsPassesTheFieldsOfTheAction(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0")
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))

	result := callTool(t, session, "change_torrents", `{"instance_id":1,"action":"setShareLimit","filter":{"categories":["movies"]},"options":{"ratioLimit":2,"shareLimitAction":"Stop"}}`)
	require.False(t, result.IsError, toolText(result))
	require.Equal(t, 1, structured[changeTorrentsAnswer](t, result).Changed)

	result = callTool(t, session, "change_torrents", `{"instance_id":1,"action":"addTags","hashes":["`+listHashOther+`"],"options":{"tags":"mcp"}}`)
	require.False(t, result.IsError, toolText(result))

	writes := rig.writes.list()
	require.Len(t, writes, 2)
	require.Equal(t, "/api/v2/torrents/setShareLimits", writes[0].path)
	require.Equal(t, []string{listHashMovie}, sentHashes(writes[0]))
	require.Equal(t, "2.00", writes[0].form.Get("ratioLimit"))
	require.Equal(t, "-2", writes[0].form.Get("seedingTimeLimit"), "a limit that the call leaves out follows the global limit")
	require.Equal(t, "-2", writes[0].form.Get("inactiveSeedingTimeLimit"))
	require.Equal(t, "/api/v2/torrents/addTags", writes[1].path)
	require.Equal(t, "mcp", writes[1].form.Get("tags"))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "change_torrents", Arguments: jsontext.Value(`{"instance_id":1,"action":"pause","all":true,"options":{"selectAll":true}}`)})
	if err == nil {
		require.True(t, result.IsError, "a field that picks torrents is no option: %s", toolText(result))
	}
	require.Len(t, rig.writes.list(), 2)
}

func TestMCPChangeTorrentsAnswersZeroWhenNothingMatches(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0")
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))

	lines := changeLines(t, func() {
		result := callTool(t, session, "change_torrents", `{"instance_id":1,"action":"pause","filter":{"categories":["music"]}}`)
		require.False(t, result.IsError, toolText(result))
		require.Equal(t, 0, structured[changeTorrentsAnswer](t, result).Changed)
	})
	require.Empty(t, lines)
	require.Empty(t, rig.writes.list())
}

type describedBulkAction struct {
	Paths map[string]struct {
		Post struct {
			RequestBody struct {
				Content map[string]struct {
					Schema struct {
						Properties map[string]struct {
							Enum []string `yaml:"enum"`
						} `yaml:"properties"`
					} `yaml:"schema"`
				} `yaml:"content"`
			} `yaml:"requestBody"`
		} `yaml:"post"`
	} `yaml:"paths"`
}

func TestMCPChangeTorrentsOffersEveryDescribedBulkActionButTheDeletes(t *testing.T) {
	spec, err := swagger.GetOpenAPISpec()
	require.NoError(t, err)
	var described describedBulkAction
	require.NoError(t, yaml.Unmarshal(spec, &described))
	actions := described.Paths["/api/instances/{instanceID}/torrents/bulk-action"].Post.RequestBody.Content["application/json"].Schema.Properties["action"].Enum
	require.Contains(t, actions, "pause")
	want := slices.DeleteFunc(slices.Clone(actions), func(action string) bool {
		return slices.Contains([]string{"delete", "deleteWithFiles", "scheduleDelete", "cancelScheduledDelete"}, action)
	})

	rig := newTorrentListRig(t, "2.16.0")
	listed, err := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite})).ListTools(t.Context(), nil)
	require.NoError(t, err)
	index := slices.IndexFunc(listed.Tools, func(tool *mcp.Tool) bool { return tool.Name == "change_torrents" })
	require.GreaterOrEqual(t, index, 0)
	var input struct {
		Properties struct {
			Action struct {
				Enum []string `json:"enum"`
			} `json:"action"`
		} `json:"properties"`
	}
	raw, err := json.Marshal(listed.Tools[index].InputSchema)
	require.NoError(t, err)
	require.NoError(t, json.Unmarshal(raw, &input))
	require.ElementsMatch(t, want, input.Properties.Action.Enum)
}

func startManyTorrentsQBittorrent(t *testing.T, count int, writes *qbitWrites) *httptest.Server {
	t.Helper()
	torrents := make([]string, count)
	for i := range torrents {
		hash := fmt.Sprintf("%040x", i+1)
		torrents[i] = `"` + hash + `":` + listTorrentJSON(hash, fmt.Sprintf("Show.%d", i), "tv", "", "uploading", listTrackerA, 10, 0, -2)
	}
	responses := map[string]string{
		"/api/v2/app/webapiVersion":   "2.16.0",
		"/api/v2/app/version":         "v5.2.0",
		"/api/v2/auth/login":          "Ok.",
		"/api/v2/app/preferences":     `{"save_path":"/data"}`,
		"/api/v2/app/buildInfo":       `{}`,
		"/api/v2/torrents/categories": `{"tv":{"name":"tv","savePath":"/data/tv"}}`,
		"/api/v2/torrents/tags":       `[]`,
		"/api/v2/transfer/info":       `{"connection_status":"connected"}`,
		"/api/v2/sync/maindata": `{"rid":1,"full_update":true,"torrents":{` + strings.Join(torrents, ",") + `},` +
			`"categories":{"tv":{"name":"tv","savePath":"/data/tv"}},"tags":[],"server_state":{"connection_status":"connected"}}`,
	}
	return serveQBittorrent(t, responses, writes)
}

func TestMCPChangeTorrentsCountsEveryPageOfALargeLibrary(t *testing.T) {
	const count = 2500
	rig := newPermissionRig(t)
	writes := &qbitWrites{}
	_, err := rig.deps.InstanceStore.Create(t.Context(), "stub", startManyTorrentsQBittorrent(t, count, writes).URL, "admin", "secret", nil, nil, false, nil)
	require.NoError(t, err)
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))

	result := callTool(t, session, "change_torrents", `{"instance_id":1,"action":"resume","all":true}`)
	require.False(t, result.IsError, toolText(result))
	require.Equal(t, count, structured[changeTorrentsAnswer](t, result).Changed)
	sent := writes.list()
	require.Len(t, sent, 1)
	require.Len(t, sentHashes(sent[0]), count)
}

func TestMCPChangeTorrentsRefusesAShareLimitThatQBittorrentCannotKeepFromRemoving(t *testing.T) {
	rig := newTorrentListRig(t, "2.15.0")
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))

	result := callTool(t, session, "change_torrents", `{"instance_id":1,"action":"setShareLimit","hashes":["`+listHashMovie+`"],"options":{"ratioLimit":2,"shareLimitAction":"Stop"}}`)
	require.True(t, result.IsError, "qBittorrent below Web API 2.15.1 drops the action and applies its global one: %s", toolText(result))
	require.Contains(t, toolText(result), "change_torrents never sets a limit that can remove torrents")
	require.Empty(t, rig.writes.list())

	result = callTool(t, session, "change_torrents", `{"instance_id":1,"action":"pause","hashes":["`+listHashMovie+`"]}`)
	require.False(t, result.IsError, "other actions still run there: %s", toolText(result))
}
