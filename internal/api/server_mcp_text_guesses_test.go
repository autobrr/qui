// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/runhistory"
)

type runResultsAnswer struct {
	Results []struct {
		TorrentName string `json:"torrentName"`
		Detail      string `json:"detail"`
	} `json:"results"`
	Total int `json:"total"`
}

func TestMCPRunResultSearchReadsNoHashFromTheDetail(t *testing.T) {
	rig := newPermissionRig(t)
	key := rig.key(t, models.AllPermissions()...)
	session := rig.mcpClient(t, key)
	var runID int64
	require.NoError(t, rig.authDB.QueryRowContext(t.Context(), `
		INSERT INTO cross_seed_runs (triggered_by, mode, status, started_at, results_kept)
		VALUES ('scheduler', 'auto', 'success', ?, TRUE)
		RETURNING id`, time.Now().UTC()).Scan(&runID))
	recorder := runhistory.New(rig.authDB, nil).Record(runhistory.RSS, runID)
	recorder.Add(t.Context(), runhistory.Result{
		Reason: runresult.NoMatch, ReleaseTitle: "Some.Show.S01.1080p.WEB-DL-GRP", TorrentName: "Some.Show.S01.1080p.WEB-DL-GRP", Detail: "matchedHash=" + listHashMovie,
	})
	recorder.Close(t.Context())

	forTheClient := func(q string) runResultsAnswer {
		return structured[struct {
			Answer runResultsAnswer `json:"answer"`
		}](t, callTool(t, session, "read_operation", fmt.Sprintf(`{"operation":"GET /cross-seed/runs/{runID}/results","path":{"runID":%d},"query":{"q":%q}}`, runID, q))).Answer
	}
	for _, guess := range []string{"matchedhash=4", "matchedhash=" + listHashMovie[:12], listHashMovie[:6], listHashMovie[1:], "matchedhash"} {
		status, body := rig.send(t, http.MethodGet, fmt.Sprintf("/api/cross-seed/runs/%d/results?q=%s", runID, url.QueryEscape(guess)), key, nil)
		require.Equal(t, http.StatusOK, status, body)
		var forTheUser runResultsAnswer
		require.NoError(t, json.Unmarshal([]byte(body), &forTheUser))
		require.Equal(t, 1, forTheUser.Total, "the user finds the result by %s, so this guess tests something", guess)

		found := forTheClient(guess)
		require.Zero(t, found.Total, guess)
		require.Empty(t, found.Results, guess)
	}

	byName := forTheClient("some.show")
	require.Equal(t, 1, byName.Total)
	require.Len(t, byName.Results, 1)
	require.Regexp(t, `^matchedHash=qui-[a-z2-7]{48}$`, byName.Results[0].Detail)
}

func TestMCPSearchTakesAStandInOnlyAsTheWholeText(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0")
	session := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))
	names := func(tool, text string) []string {
		found := structured[torrentSearchAnswer](t, callTool(t, session, tool, fmt.Sprintf(`{"instance_id":1,"fields":["name"],"filter":{"text":%q}}`, text)))
		names := make([]string, len(found.Torrents))
		for i, row := range found.Torrents {
			names[i] = *row.Name
		}
		return names
	}
	require.Equal(t, []string{"Show.Alpha.S01"}, names("search_torrents", "*.s0[|1|]"), "a glob with a digit of its own finds a name")

	for hash, name := range map[string]string{listHashTV1: "Show.Alpha.S01", listHashTV2: "Show.Beta.S02", listHashMovie: "Film.Delta"} {
		standIn := standInFor(t, session, hash)
		require.Equal(t, []string{name}, names("search_torrents", standIn))
		for _, text := range []string{"*.s0[|" + standIn + "|]", "* -*.s0[|" + standIn + "|]", "show " + standIn, standIn + "|" + standIn} {
			require.Empty(t, names("search_torrents", text), text)
			counted := structured[torrentSearchAnswer](t, callTool(t, session, "summarize_torrents", fmt.Sprintf(`{"instance_id":1,"filter":{"text":%q}}`, text)))
			require.Zero(t, counted.Matches.Total, text)
			changed := callTool(t, session, "change_torrents", fmt.Sprintf(`{"instance_id":1,"action":"pause","filter":{"text":%q}}`, text))
			require.NotContains(t, toolText(changed), hash)
		}
	}
	require.Empty(t, rig.writes.list(), "a text that qui does not search picks no torrent to change")
}

func TestMCPReadLogsHoldsBackALastLineThatAWriteCutShort(t *testing.T) {
	whole := joinLines(fixtureLines(3))
	cut := `{"level":"info","time":"2026-11-30T21:00:00Z","message":"recheck of ` + listHashMovie[:17]
	rig := newLogsRig(t, whole+cut)

	for _, file := range logFiles {
		require.Equal(t, scrubbed(whole), readLogs(t, rig.calls, fmt.Sprintf(`{"file":%q}`, file)).Text, file)
	}

	require.NoError(t, os.WriteFile(filepath.Join(rig.dir, plainLog), []byte(whole+cut+listHashMovie[17:]+` done"}`+"\n"), 0o600))
	text := readLogs(t, rig.calls, fmt.Sprintf(`{"file":%q}`, plainLog)).Text
	require.Contains(t, text, "recheck of qui-")
	require.NotContains(t, text, listHashMovie[:17])
}
