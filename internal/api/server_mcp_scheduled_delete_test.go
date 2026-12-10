// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"slices"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/scheduleddelete"
)

type scheduleTorrentsAnswer struct {
	Deleted      int  `json:"deleted"`
	DeletedFiles bool `json:"deleted_files"`
	Scheduled    int  `json:"scheduled"`
}

func scheduledDeleteOn(deps *Dependencies) {
	deps.Experimental = experimental.New([]string{string(experimental.ProblemReports), string(experimental.SearchStream), string(experimental.ScheduledDelete)})
}

func (rig *torrentListRig) scheduled(t *testing.T) map[string]scheduleddelete.Terms {
	t.Helper()
	found := map[string]scheduleddelete.Terms{}
	for _, schedule := range rig.deps.ScheduledDeletes.List(1) {
		found[schedule.Hash] = schedule.Terms
	}
	return found
}

func scheduleTerms(t *testing.T, seconds *int64, ratio *float64, files bool) scheduleddelete.Terms {
	t.Helper()
	terms, err := scheduleddelete.NewTerms(seconds, ratio, files, false)
	require.NoError(t, err)
	return terms
}

func toolSchemas(t *testing.T, session *mcp.ClientSession, name string) (*mcp.Tool, map[string]any, map[string]any) {
	t.Helper()
	listed, err := session.ListTools(t.Context(), nil)
	require.NoError(t, err)
	index := slices.IndexFunc(listed.Tools, func(tool *mcp.Tool) bool { return tool.Name == name })
	require.GreaterOrEqual(t, index, 0, name)
	tool := listed.Tools[index]
	properties := func(schema any) map[string]any {
		raw, err := json.Marshal(schema)
		require.NoError(t, err)
		var decoded struct {
			Properties map[string]any `json:"properties"`
		}
		require.NoError(t, json.Unmarshal(raw, &decoded))
		return decoded.Properties
	}
	return tool, properties(tool.InputSchema), properties(tool.OutputSchema)
}

func TestMCPDeleteTorrentsSchedulesTheCountedTorrentsAndDeletesNothing(t *testing.T) {
	for _, tc := range []struct {
		name, input string
		want        scheduleddelete.Terms
	}{
		{"a seeding time", `{"instance_id":1,"filter":{"categories":["tv"]},"delete_files":false,"expected_count":3,"seeding_time_seconds":86400}`,
			scheduleTerms(t, new(int64(86400)), nil, false)},
		{"a ratio, with the files", `{"instance_id":1,"filter":{"categories":["tv"]},"delete_files":true,"expected_count":3,"ratio":1.5}`,
			scheduleTerms(t, nil, new(1.5), true)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rig := newTorrentListRig(t, "2.16.0", allowMCPDeletes(t), scheduledDeleteOn)
			session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))

			var answer scheduleTorrentsAnswer
			lines := changeLines(t, func() {
				result := callTool(t, session, "delete_torrents", tc.input)
				require.False(t, result.IsError, toolText(result))
				answer = structured[scheduleTorrentsAnswer](t, result)
			})
			require.Equal(t, scheduleTorrentsAnswer{Scheduled: 3}, answer, "a schedule deletes no files now")
			require.Empty(t, rig.writes.list(), "a schedule sends nothing to qBittorrent")
			require.Equal(t, map[string]scheduleddelete.Terms{listHashTV1: tc.want, listHashTV2: tc.want, listHashTV3: tc.want}, rig.scheduled(t))
			require.Len(t, lines, 1)
			for _, field := range []string{`"tool":"delete_torrents"`, `"action":"scheduleDelete"`, `"instance":"1"`, `"torrents":3`} {
				require.Contains(t, lines[0], field)
			}
		})
	}
}

func TestMCPScheduleDeleteIsRefusedAsADeleteIs(t *testing.T) {
	for _, tc := range []struct {
		name, input, refusal string
		allowDeletes         bool
	}{
		{"Allow deletes is off", `{"instance_id":1,"filter":{"categories":["tv"]},"delete_files":false,"expected_count":3,"seeding_time_seconds":60}`,
			"deletes are turned off in qui's MCP settings", false},
		{"a count that is too low", `{"instance_id":1,"filter":{"categories":["tv"]},"delete_files":false,"expected_count":2,"ratio":1}`,
			"the call names 3 torrents, not the 2 that it expects", true},
		{"a seeding time of zero", `{"instance_id":1,"filter":{"categories":["tv"]},"delete_files":false,"expected_count":3,"seeding_time_seconds":0}`,
			"seeding_time_seconds", true},
		{"a ratio of null", `{"instance_id":1,"filter":{"categories":["tv"]},"delete_files":false,"expected_count":3,"ratio":null}`,
			"ratio", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			setup := []func(*Dependencies){scheduledDeleteOn}
			if tc.allowDeletes {
				setup = append(setup, allowMCPDeletes(t))
			}
			rig := newTorrentListRig(t, "2.16.0", setup...)
			session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))

			lines := changeLines(t, func() {
				result := callTool(t, session, "delete_torrents", tc.input)
				require.True(t, result.IsError, toolText(result))
				require.Contains(t, toolText(result), tc.refusal)
			})
			require.Empty(t, lines)
			require.Empty(t, rig.writes.list())
			require.Empty(t, rig.scheduled(t))
		})
	}
}

func TestMCPChangeTorrentsCancelsAScheduledDeleteWhileDeletesAreOff(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0", scheduledDeleteOn)
	terms := scheduleTerms(t, new(int64(60)), nil, true)
	require.NoError(t, rig.deps.ScheduledDeletes.Schedule(t.Context(), 1, []scheduleddelete.Torrent{
		{Hash: listHashTV1, AddedOn: 1}, {Hash: listHashTV2, AddedOn: 1}, {Hash: listHashMovie, AddedOn: 1},
	}, terms))
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))

	var changed changeTorrentsAnswer
	lines := changeLines(t, func() {
		result := callTool(t, session, "change_torrents", `{"instance_id":1,"action":"cancelScheduledDelete","filter":{"categories":["tv"]}}`)
		require.False(t, result.IsError, toolText(result))
		changed = structured[changeTorrentsAnswer](t, result)
	})
	require.Equal(t, 3, changed.Changed)
	require.Empty(t, rig.writes.list(), "a cancel sends nothing to qBittorrent")
	require.Equal(t, map[string]scheduleddelete.Terms{listHashMovie: terms}, rig.scheduled(t))
	require.Len(t, lines, 1)
	require.Contains(t, lines[0], `"action":"cancelScheduledDelete"`)
}

func TestMCPChangeTorrentsRefusesScheduleDeleteAndNamesDeleteTorrents(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0", allowMCPDeletes(t), scheduledDeleteOn)
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))

	result := callTool(t, session, "change_torrents", `{"instance_id":1,"action":"scheduleDelete","all":true}`)
	require.True(t, result.IsError, toolText(result))
	require.Contains(t, toolText(result), "delete_torrents")
	require.Empty(t, rig.writes.list())
	require.Empty(t, rig.scheduled(t))
}

func TestMCPOffersNoScheduledDeleteWhileTheFeatureIsOff(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0", allowMCPDeletes(t))
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))

	deleteTool, deleteIn, deleteOut := toolSchemas(t, session, "delete_torrents")
	require.NotContains(t, deleteIn, "seeding_time_seconds")
	require.NotContains(t, deleteIn, "ratio")
	require.NotContains(t, deleteOut, "scheduled")
	changeTool, _, _ := toolSchemas(t, session, "change_torrents")
	for _, description := range []string{deleteTool.Description, changeTool.Description} {
		require.NotContains(t, description, "schedul")
		require.NotContains(t, description, "Schedul")
	}

	for _, call := range []struct{ tool, input string }{
		{"delete_torrents", `{"instance_id":1,"filter":{"categories":["tv"]},"delete_files":false,"expected_count":3,"seeding_time_seconds":60}`},
		{"delete_torrents", `{"instance_id":1,"filter":{"categories":["tv"]},"delete_files":false,"expected_count":3,"ratio":1}`},
		{"change_torrents", `{"instance_id":1,"action":"scheduleDelete","all":true}`},
		{"change_torrents", `{"instance_id":1,"action":"cancelScheduledDelete","all":true}`},
	} {
		result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: call.tool, Arguments: jsontext.Value(call.input)})
		if err == nil {
			require.True(t, result.IsError, "%s ran: %s", call.input, toolText(result))
		}
	}
	require.Empty(t, rig.writes.list())
	require.Empty(t, rig.scheduled(t))
}

func TestMCPOffersScheduledDeleteWhileTheFeatureIsOn(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0", scheduledDeleteOn)
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}))

	_, deleteIn, deleteOut := toolSchemas(t, session, "delete_torrents")
	require.Contains(t, deleteIn, "seeding_time_seconds")
	require.Contains(t, deleteIn, "ratio")
	require.Contains(t, deleteOut, "scheduled")
	_, changeIn, _ := toolSchemas(t, session, "change_torrents")
	raw, err := json.Marshal(changeIn["action"])
	require.NoError(t, err)
	var action struct {
		Enum []string `json:"enum"`
	}
	require.NoError(t, json.Unmarshal(raw, &action))
	require.Contains(t, action.Enum, "cancelScheduledDelete")
	require.NotContains(t, action.Enum, "delete")
}
