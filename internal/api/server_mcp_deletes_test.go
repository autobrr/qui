// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/jsontext"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

const deleteTVTag = `{"operation":"DELETE /instances/{instanceID}/tags","path":{"instanceID":1},"body":{"tags":["old"]}}`

type deleteTorrentsAnswer struct {
	Deleted      int  `json:"deleted"`
	DeletedFiles bool `json:"deleted_files"`
}

func allowMCPDeletes(t *testing.T) func(*Dependencies) {
	return func(deps *Dependencies) {
		require.NoError(t, deps.MCPSettingsStore.Set(t.Context(), models.MCPSettings{Enabled: true, AllowDeletes: true}))
	}
}

func deleteTV(count int, files bool) string {
	return `{"instance_id":1,"filter":{"categories":["tv"]},"delete_files":` + strconv.FormatBool(files) + `,"expected_count":` + strconv.Itoa(count) + `}`
}

func TestMCPDeletesRunOnlyAfterAllowDeletesIsTurnedOn(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0")
	session := rig.mcpClient(t, newUsedAPIKey(t, rig.authDB, "claude desktop", []models.Permission{{Area: models.AreaTorrents, Level: models.LevelWrite}}, nil))
	tools := toolNames(t, session)
	require.Subset(t, tools, []string{"delete_operation", "delete_torrents"})

	require.Empty(t, changeLines(t, func() {
		for _, call := range []struct{ tool, input string }{{"delete_torrents", deleteTV(3, false)}, {"delete_operation", deleteTVTag}} {
			result := callTool(t, session, call.tool, call.input)
			require.True(t, result.IsError, "%s ran: %s", call.tool, toolText(result))
			require.Equal(t, "deletes are turned off in qui's MCP settings", toolText(result), call.tool)
		}
	}))
	require.Empty(t, rig.writes.list())

	status, body := rig.sendBody(t, http.MethodPut, mcpSettingsPath, "", rig.sessionCookie(t), `{"allowDeletes":true}`)
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, tools, toolNames(t, session), "the tool list stays the same when the setting changes")

	var deleted deleteTorrentsAnswer
	lines := changeLines(t, func() {
		result := callTool(t, session, "delete_torrents", deleteTV(3, false))
		require.False(t, result.IsError, toolText(result))
		deleted = structured[deleteTorrentsAnswer](t, result)
		result = callTool(t, session, "delete_operation", deleteTVTag)
		require.False(t, result.IsError, toolText(result))
	})
	require.Equal(t, deleteTorrentsAnswer{Deleted: 3}, deleted)
	writes := rig.writes.list()
	require.Len(t, writes, 2, "%v", writes)
	require.Equal(t, "/api/v2/torrents/delete", writes[0].path)
	require.Equal(t, []string{listHashTV1, listHashTV2, listHashTV3}, sentHashes(writes[0]))
	require.Equal(t, "false", writes[0].form.Get("deleteFiles"))
	require.Equal(t, "/api/v2/torrents/deleteTags", writes[1].path)
	require.Equal(t, "old", writes[1].form.Get("tags"))
	require.Len(t, lines, 2)
	for _, field := range []string{`"level":"info"`, `"apiKey":"claude desktop"`, `"tool":"delete_torrents"`, `"action":"delete"`, `"instance":"1"`, `"torrents":3`} {
		require.Contains(t, lines[0], field)
	}
	for _, field := range []string{`"apiKey":"claude desktop"`, `"tool":"delete_operation"`, `"operation":"DELETE /instances/{instanceID}/tags"`} {
		require.Contains(t, lines[1], field)
	}
}

func TestMCPDeleteTorrentsDeletesExactlyTheTorrentsThatItCounted(t *testing.T) {
	for _, tc := range []struct {
		name, input string
		files       string
		want        []string
	}{
		{"a filter, keeping the files", deleteTV(3, false), "false", []string{listHashTV1, listHashTV2, listHashTV3}},
		{"a filter, with the files", deleteTV(3, true), "true", []string{listHashTV1, listHashTV2, listHashTV3}},
		{"hashes, with the files", `{"instance_id":1,"hashes":["` + listHashMovie + `","` + listHashOther + `"],"delete_files":true,"expected_count":2}`, "true", []string{listHashMovie, listHashOther}},
		{"all, keeping the files", `{"instance_id":1,"all":true,"delete_files":false,"expected_count":5}`, "false", []string{listHashTV1, listHashTV2, listHashTV3, listHashMovie, listHashOther}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rig := newTorrentListRig(t, "2.16.0", allowMCPDeletes(t))
			session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))

			result := callTool(t, session, "delete_torrents", tc.input)
			require.False(t, result.IsError, toolText(result))
			require.Equal(t, len(tc.want), structured[deleteTorrentsAnswer](t, result).Deleted)
			writes := rig.writes.list()
			require.Len(t, writes, 1, "%v", writes)
			require.Equal(t, "/api/v2/torrents/delete", writes[0].path)
			require.Equal(t, tc.want, sentHashes(writes[0]))
			require.Equal(t, tc.files, writes[0].form.Get("deleteFiles"))
		})
	}
}

func TestMCPDeleteTorrentsRefusesACallThatQBittorrentMustNotReceive(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0", allowMCPDeletes(t))
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))

	for _, tc := range []struct {
		name, input, refusal string
	}{
		{"a count that is too low", deleteTV(2, false), "the call names 3 torrents, not the 2 that it expects, so qui deleted nothing"},
		{"a torrent that matches the filter and arrived after the user counted", `{"instance_id":1,"filter":{"trackers":["two.example.invalid"]},"delete_files":true,"expected_count":1}`,
			"the call names 2 torrents, not the 1 that it expects"},
		{"a hash that is not on the instance", `{"instance_id":1,"hashes":["` + listHashMovie + `","` + stubHashA + `"],"delete_files":false,"expected_count":2}`,
			"the call names 1 torrents, not the 2"},
		{"no target", `{"instance_id":1,"delete_files":false,"expected_count":0}`, "name the torrents"},
		{"a broken Expression filter", `{"instance_id":1,"filter":{"expression":"Ratio >"},"delete_files":false,"expected_count":0}`, "the Expression filter does not compile"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			lines := changeLines(t, func() {
				result := callTool(t, session, "delete_torrents", tc.input)
				require.True(t, result.IsError, toolText(result))
				require.Contains(t, toolText(result), tc.refusal)
			})
			require.Empty(t, lines)
			require.Empty(t, rig.writes.list())
		})
	}

	t.Run("a call that leaves out the count or whether the files go", func(t *testing.T) {
		for _, input := range []string{
			`{"instance_id":1,"filter":{"categories":["tv"]},"delete_files":false}`,
			`{"instance_id":1,"filter":{"categories":["tv"]},"expected_count":3}`,
		} {
			result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "delete_torrents", Arguments: jsontext.Value(input)})
			if err == nil {
				require.True(t, result.IsError, "%s ran: %s", input, toolText(result))
			}
		}
		require.Empty(t, rig.writes.list())
	})
}

func TestMCPDeleteOperationRunsOnlyADestructiveOperation(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0", allowMCPDeletes(t))
	session := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))

	for _, tc := range []struct {
		name, input, refusal string
	}{
		{"a General Operation", `{"operation":"POST /instances/{instanceID}/tags","path":{"instanceID":1},"body":{"tags":["new"]}}`, "deletes nothing; run it through `write_operation`"},
		{"an Off limits Operation", `{"operation":"PUT /instances/{instanceID}","path":{"instanceID":1},"body":{}}`, reasonCredential},
		{"the Operation of a Named tool", `{"operation":"POST /instances/{instanceID}/torrents/bulk-action","path":{"instanceID":1},"body":{"action":"delete","selectAll":true}}`, "`change_torrents` or `delete_torrents`"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			result := callTool(t, session, "delete_operation", tc.input)
			require.True(t, result.IsError, toolText(result))
			require.Contains(t, toolText(result), tc.refusal)
		})
	}
	require.Empty(t, rig.writes.list())

	result := callTool(t, session, "delete_operation", deleteTVTag)
	require.False(t, result.IsError, toolText(result))
	writes := rig.writes.list()
	require.Len(t, writes, 1)
	require.Equal(t, "/api/v2/torrents/deleteTags", writes[0].path)
}

func TestMCPRemovesTrackersOnlyThroughDeleteOperation(t *testing.T) {
	removeTrackers := `{"instance_id":1,"action":"removeTrackers","hashes":["` + listHashTV1 + `"],"options":{"trackerURLs":"` + listTrackerA + `"}}`
	removeOne := `{"operation":"DELETE /instances/{instanceID}/torrents/{hash}/trackers","path":{"instanceID":1,"hash":"` + listHashTV1 + `"},"body":{"urls":"` + listTrackerA + `"}}`

	rig := newTorrentListRig(t, "2.16.0")
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))
	result := callTool(t, session, "delete_operation", removeOne)
	require.True(t, result.IsError, toolText(result))
	require.Equal(t, "deletes are turned off in qui's MCP settings", toolText(result))

	status, body := rig.sendBody(t, http.MethodPut, mcpSettingsPath, "", rig.sessionCookie(t), `{"allowDeletes":true}`)
	require.Equal(t, http.StatusOK, status, body)
	for _, input := range []string{
		removeTrackers,
		`{"instance_id":1,"action":"setShareLimit","hashes":["` + listHashMovie + `"],"options":{"ratioLimit":2,"shareLimitAction":"Remove"}}`,
		`{"instance_id":1,"action":"editTrackers","all":true,"options":{"trackerOldURL":"` + listTrackerA + `","trackerNewURL":"https://three.example.invalid/announce"}}`,
	} {
		result := callTool(t, session, "change_torrents", input)
		require.True(t, result.IsError, "change_torrents deletes nothing, also while deletes are allowed: %s", toolText(result))
	}
	require.Contains(t, toolText(callTool(t, session, "change_torrents", removeTrackers)), "change_torrents never removes trackers")
	require.Empty(t, rig.writes.list())

	result = callTool(t, session, "delete_operation", removeOne)
	require.False(t, result.IsError, toolText(result))
	writes := rig.writes.list()
	require.Len(t, writes, 1, "%v", writes)
	require.Equal(t, "/api/v2/torrents/removeTrackers", writes[0].path)
	require.Equal(t, listHashTV1, writes[0].form.Get("hash"))
}

const listHashCrossSeed = "6660000000000000000000000000000000000000"

func newSharedFilesRig(t *testing.T) *torrentListRig {
	t.Helper()
	rig := &torrentListRig{permissionRig: newPermissionRig(t, allowMCPDeletes(t)), writes: &qbitWrites{}}
	torrents := `"` + listHashTV1 + `":` + listTorrentJSON(listHashTV1, "Show.Alpha.S01", "tv", "", "uploading", listTrackerA, 300, 0, 1440) + `,` +
		`"` + listHashCrossSeed + `":` + listTorrentJSON(listHashCrossSeed, "Show.Alpha.S01", "tv", "", "uploading", listTrackerB, 300, 0, 1440) + `,` +
		`"` + listHashMovie + `":` + listTorrentJSON(listHashMovie, "Film.Delta", "movies", "", "uploading", listTrackerB, 300, 0, 1440)
	trackers := `"` + listTrackerA + `":["` + listHashTV1 + `"],"` + listTrackerB + `":["` + listHashCrossSeed + `","` + listHashMovie + `"]`
	responses := listResponses("2.16.0", torrents, trackers)
	responses["/api/v2/torrents/files"] = `[{"index":0,"name":"Show.Alpha.S01/Show.Alpha.S01E01.mkv","size":300,"progress":1,"priority":1}]`
	instance, err := rig.deps.InstanceStore.Create(t.Context(), "stub", serveQBittorrent(t, responses, rig.writes).URL, "admin", "secret", nil, nil, false, nil)
	require.NoError(t, err)
	require.Equal(t, 1, instance.ID)
	return rig
}

func TestMCPDeleteTorrentsKeepsTheFilesOfATorrentOutsideTheCall(t *testing.T) {
	deleteHashes := func(files bool, hashes ...string) string {
		return `{"instance_id":1,"hashes":["` + strings.Join(hashes, `","`) + `"],"delete_files":` + strconv.FormatBool(files) + `,"expected_count":` + strconv.Itoa(len(hashes)) + `}`
	}

	t.Run("a cross-seed outside the call refuses the delete with files", func(t *testing.T) {
		rig := newSharedFilesRig(t)
		session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))
		result := callTool(t, session, "delete_torrents", deleteHashes(true, listHashTV1))
		require.True(t, result.IsError, toolText(result))
		require.Contains(t, toolText(result), "1 torrents outside this call use the files that delete_files would delete, so qui deleted nothing: Show.Alpha.S01 ("+standInFor(t, session, listHashCrossSeed)+" on instance 1, stub); keep the files with delete_files false, or add those torrents to the call")
		require.Empty(t, rig.writes.list())
	})

	for _, tc := range []struct {
		name, input, files string
		want               []string
	}{
		{"a call that includes the cross-seed deletes both with their files", deleteHashes(true, listHashTV1, listHashCrossSeed), "true", []string{listHashTV1, listHashCrossSeed}},
		{"a call that keeps the files deletes the torrent", deleteHashes(false, listHashTV1), "false", []string{listHashTV1}},
		{"a torrent whose files no other torrent uses goes with its files", deleteHashes(true, listHashMovie), "true", []string{listHashMovie}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rig := newSharedFilesRig(t)
			session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))
			result := callTool(t, session, "delete_torrents", tc.input)
			require.False(t, result.IsError, toolText(result))
			writes := rig.writes.list()
			require.Len(t, writes, 1, "%v", writes)
			require.Equal(t, "/api/v2/torrents/delete", writes[0].path)
			require.ElementsMatch(t, tc.want, sentHashes(writes[0]))
			require.Equal(t, tc.files, writes[0].form.Get("deleteFiles"))
		})
	}
}
