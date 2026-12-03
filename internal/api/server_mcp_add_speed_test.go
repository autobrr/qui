// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"strconv"
	"sync"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

const stubMagnet = "magnet:?xt=urn:btih:ccc0000000000000000000000000000000000000&dn=Show.S02.1080p.WEB-DL-GRP&tr=https%3A%2F%2Ftracker.example.invalid%2Fannounce"

func clientWritesTo(rig *secretsRig, endpoint string) []stubClientWrite {
	var writes []stubClientWrite
	for _, write := range rig.stubClientWrites() {
		if write.endpoint == endpoint {
			writes = append(writes, write)
		}
	}
	return writes
}

func TestMCPAddTorrentSendsTheLinkWithItsCategoryAndTags(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, newUsedAPIKey(t, rig.authDB, "claude desktop", []models.Permission{{Area: models.AreaTorrents, Level: models.LevelWrite}}, nil))

	var result addTorrentResult
	lines := changeLines(t, func() {
		result = structured[addTorrentResult](t, callTool(t, session, "add_torrent", `{"instance_id":1,"links":["`+stubMagnet+`"],"category":"tv","tags":["mcp","later"],"stopped":true}`))
	})
	require.Equal(t, addTorrentResult{Added: 1}, result)

	adds := clientWritesTo(rig, "torrents/add")
	require.Len(t, adds, 1)
	require.Equal(t, stubMagnet, adds[0].form.Get("urls"))
	require.Equal(t, "tv", adds[0].form.Get("category"))
	require.Equal(t, "mcp,later", adds[0].form.Get("tags"))
	require.Equal(t, "true", adds[0].form.Get("stopped"))

	require.Len(t, lines, 1)
	for _, field := range []string{`"level":"info"`, `"apiKey":"claude desktop"`, `"tool":"add_torrent"`, `"operation":"POST /instances/{instanceID}/torrents"`, `"instance":"1"`, `"torrents":1`} {
		require.Contains(t, lines[0], field)
	}
}

type addTorrentResult struct {
	Added  int `json:"added"`
	Failed int `json:"failed"`
}

func TestMCPAddTorrentNeverSendsAnIndexerOrAFile(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))

	result := callTool(t, session, "add_torrent", `{"instance_id":1,"links":["`+rig.feedLink+`"],"indexer_id":1,"torrent":"`+walkTorrent+`"}`)
	require.True(t, result.IsError, "the tool takes no indexer and no file: %s", toolText(result))
	require.Empty(t, rig.stubClientWrites())

	result = callTool(t, session, "add_torrent", `{"instance_id":1,"links":["`+rig.feedLink+`"]}`)
	require.Equal(t, addTorrentResult{Added: 1}, structured[addTorrentResult](t, result))
	adds := clientWritesTo(rig, "torrents/add")
	require.Len(t, adds, 1)
	require.Equal(t, "application/x-www-form-urlencoded", adds[0].contentType, "a .torrent file would come as a multipart upload")
	require.Equal(t, rig.feedLink, adds[0].form.Get("urls"), "qBittorrent fetches the web link itself")
	require.Empty(t, rig.downloads, "qui fetched the link from the indexer")

	for _, link := range []string{"/data/Show.S02.torrent", "file:///data/Show.S02.torrent", stubMagnet + ",/data/Show.S02.torrent"} {
		result := callTool(t, session, "add_torrent", `{"instance_id":1,"links":["`+link+`"]}`)
		require.True(t, result.IsError, link)
		require.Contains(t, toolText(result), "do this in qui", link)
	}
	require.Len(t, clientWritesTo(rig, "torrents/add"), 1)

	for _, link := range []string{"https://downloads.example.invalid/file.torrent?ids=1,2", stubMagnet + ","} {
		result := callTool(t, session, "add_torrent", `{"instance_id":1,"links":["`+link+`"]}`)
		require.True(t, result.IsError, link)
		require.Contains(t, toolText(result), "comma", "qui's add route splits a link at a comma, so the tool names the comma: %s", link)
	}
	result = callTool(t, session, "add_torrent", `{"instance_id":1,"links":[]}`)
	require.True(t, result.IsError, "a call with no link is refused: %s", toolText(result))
	require.Len(t, clientWritesTo(rig, "torrents/add"), 1)
}

type speedLimitsResult struct {
	UploadLimit            int64 `json:"upload_limit"`
	AlternativeSpeedLimits bool  `json:"alternative_speed_limits"`
}

func TestMCPSetSpeedLimitsSendsOnlyTheLimits(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, newUsedAPIKey(t, rig.authDB, "claude desktop", []models.Permission{{Area: models.AreaInstances, Level: models.LevelWrite}}, nil))

	lines := changeLines(t, func() {
		result := callTool(t, session, "set_speed_limits", `{"instance_id":1,"upload_limit":5000000}`)
		require.False(t, result.IsError, toolText(result))
	})
	sets := clientWritesTo(rig, "app/setPreferences")
	require.Len(t, sets, 1)
	var sent map[string]any
	require.NoError(t, json.Unmarshal([]byte(sets[0].form.Get("json")), &sent))
	require.Equal(t, map[string]any{"up_limit": float64(5000000)}, sent)
	require.Len(t, lines, 1)
	for _, field := range []string{`"apiKey":"claude desktop"`, `"tool":"set_speed_limits"`, `"operation":"PATCH /instances/{instanceID}/preferences"`, `"instance":"1"`} {
		require.Contains(t, lines[0], field)
	}

	result := callTool(t, session, "set_speed_limits", `{"instance_id":1,"upload_limit":1,"autorun_program":"/bin/sh","proxy_ip":"proxy.example.invalid"}`)
	require.True(t, result.IsError, "the tool takes only limits: %s", toolText(result))
	require.Len(t, clientWritesTo(rig, "app/setPreferences"), 1)

	result = callTool(t, session, "set_speed_limits", `{"instance_id":1,"download_limit":-1}`)
	require.True(t, result.IsError)
	result = callTool(t, session, "set_speed_limits", `{"instance_id":1}`)
	require.True(t, result.IsError)
	require.Len(t, clientWritesTo(rig, "app/setPreferences"), 1)
}

func TestMCPSetSpeedLimitsSwitchesTheAlternativeLimits(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaInstances, Level: models.LevelWrite}))
	toggles := func() int { return len(clientWritesTo(rig, "transfer/toggleSpeedLimitsMode")) }

	for _, step := range []struct {
		turnOn      bool
		wantToggles int
		wantLines   int
	}{
		{turnOn: true, wantToggles: 1, wantLines: 1},
		{turnOn: true, wantToggles: 1, wantLines: 0},
		{turnOn: false, wantToggles: 2, wantLines: 1},
	} {
		var result speedLimitsResult
		lines := changeLines(t, func() {
			result = structured[speedLimitsResult](t, callTool(t, session, "set_speed_limits", `{"instance_id":1,"alternative_speed_limits":`+strconv.FormatBool(step.turnOn)+`}`))
		})
		require.Equal(t, step.turnOn, result.AlternativeSpeedLimits)
		require.Equal(t, step.wantToggles, toggles())
		require.Len(t, lines, step.wantLines, "a switch that is already where the call asks changes nothing")
	}
	require.Empty(t, clientWritesTo(rig, "app/setPreferences"))
}

func TestMCPSetSpeedLimitsCallsAtOnceDoNotUndoEachOther(t *testing.T) {
	rig := newSecretsRig(t)
	key := rig.key(t, models.Permission{Area: models.AreaInstances, Level: models.LevelWrite})
	sessions := []*mcp.ClientSession{rig.mcpClient(t, key), rig.mcpClient(t, key)}

	for round := range 10 {
		turnOn := round%2 == 0
		results := make([]*mcp.CallToolResult, len(sessions))
		errs := make([]error, len(sessions))
		var wg sync.WaitGroup
		for i, session := range sessions {
			wg.Go(func() {
				results[i], errs[i] = session.CallTool(t.Context(), &mcp.CallToolParams{
					Name: "set_speed_limits", Arguments: jsontext.Value(`{"instance_id":1,"alternative_speed_limits":` + strconv.FormatBool(turnOn) + `}`),
				})
			})
		}
		wg.Wait()
		for i := range sessions {
			require.NoError(t, errs[i])
			require.Equal(t, turnOn, structured[speedLimitsResult](t, results[i]).AlternativeSpeedLimits, "round %d", round)
		}
		require.Len(t, clientWritesTo(rig, "transfer/toggleSpeedLimitsMode"), round+1, "round %d: two calls that ask for the same state switch once", round)
	}
}
