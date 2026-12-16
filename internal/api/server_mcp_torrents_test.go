// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

const (
	listHashTV1   = "1110000000000000000000000000000000000000"
	listHashTV2   = "2220000000000000000000000000000000000000"
	listHashTV3   = "3330000000000000000000000000000000000000"
	listHashMovie = "4440000000000000000000000000000000000000"
	listHashOther = "5550000000000000000000000000000000000000"
	listTrackerA  = "https://one.example.invalid/announce"
	listTrackerB  = "https://two.example.invalid/announce"
)

func listTorrentJSON(hash, name, category, tags, state, tracker string, size, left, seedingLimit int) string {
	return `{"hash":"` + hash + `","name":"` + name + `","category":"` + category + `","tags":"` + tags + `","state":"` + state + `",` +
		`"size":` + strconv.Itoa(size) + `,"total_size":` + strconv.Itoa(size) + `,"amount_left":` + strconv.Itoa(left) + `,` +
		`"seeding_time_limit":` + strconv.Itoa(seedingLimit) + `,"progress":1,"added_on":1,"save_path":"/data","content_path":"/data/` + name + `","tracker":"` + tracker + `"}`
}

type qbitWrite struct {
	path string
	form url.Values
}

type qbitWrites struct {
	mu   sync.Mutex
	sent []qbitWrite
}

func (w *qbitWrites) list() []qbitWrite {
	w.mu.Lock()
	defer w.mu.Unlock()
	return slices.Clone(w.sent)
}

func startListQBittorrent(t *testing.T, webAPI string, writes *qbitWrites) *httptest.Server {
	t.Helper()
	torrents := `"` + listHashTV1 + `":` + listTorrentJSON(listHashTV1, "Show.Alpha.S01", "tv", "hd", "uploading", listTrackerA, 300, 0, 1440) + `,` +
		`"` + listHashTV2 + `":` + listTorrentJSON(listHashTV2, "Show.Beta.S02", "tv", "hd, old", "stalledUP", listTrackerA, 500, 0, 1440) + `,` +
		`"` + listHashTV3 + `":` + listTorrentJSON(listHashTV3, "Show.Gamma.S03", "tv", "", "stoppedUP", listTrackerA, 100, 0, 1440) + `,` +
		`"` + listHashMovie + `":` + listTorrentJSON(listHashMovie, "Film.Delta", "movies", "", "downloading", listTrackerB, 900, 400, -2) + `,` +
		`"` + listHashOther + `":` + listTorrentJSON(listHashOther, "Misc.Epsilon", "", "", "error", listTrackerB, 50, 0, -1)
	trackers := `"` + listTrackerA + `":["` + listHashTV1 + `","` + listHashTV2 + `","` + listHashTV3 + `"],"` + listTrackerB + `":["` + listHashMovie + `","` + listHashOther + `"]`
	return serveQBittorrent(t, listResponses(webAPI, torrents, trackers), writes)
}

func listResponses(webAPI, torrents, trackers string) map[string]string {
	return map[string]string{
		"/api/v2/app/webapiVersion":   webAPI,
		"/api/v2/app/version":         "v5.2.0",
		"/api/v2/auth/login":          "Ok.",
		"/api/v2/app/preferences":     `{"save_path":"/data"}`,
		"/api/v2/app/buildInfo":       `{}`,
		"/api/v2/torrents/categories": `{"tv":{"name":"tv","savePath":"/data/tv"},"movies":{"name":"movies","savePath":"/data/movies"}}`,
		"/api/v2/torrents/tags":       `["hd","old"]`,
		"/api/v2/torrents/trackers":   `[{"url":"` + listTrackerA + `","status":2}]`,
		"/api/v2/transfer/info":       `{"connection_status":"connected"}`,
		"/api/v2/sync/maindata": `{"rid":1,"full_update":true,"torrents":{` + torrents + `},` +
			`"categories":{"tv":{"name":"tv","savePath":"/data/tv"},"movies":{"name":"movies","savePath":"/data/movies"}},"tags":["hd","old"],` +
			`"trackers":{` + trackers + `},` +
			`"server_state":{"connection_status":"connected"}}`,
	}
}

func serveQBittorrent(t *testing.T, responses map[string]string, writes *qbitWrites) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		response, ok := responses[r.URL.Path]
		if !ok && r.Method == http.MethodPost && strings.HasPrefix(r.URL.Path, "/api/v2/torrents/") {
			if err := r.ParseForm(); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			writes.mu.Lock()
			writes.sent = append(writes.sent, qbitWrite{path: r.URL.Path, form: r.PostForm})
			writes.mu.Unlock()
			return
		}
		if !ok {
			http.NotFound(w, r)
			return
		}
		_, _ = io.WriteString(w, response)
	}))
	t.Cleanup(srv.Close)
	return srv
}

type torrentListRig struct {
	*permissionRig

	writes *qbitWrites
}

func newTorrentListRig(t *testing.T, webAPI string, setup ...func(*Dependencies)) *torrentListRig {
	t.Helper()
	rig := &torrentListRig{permissionRig: newPermissionRig(t, setup...), writes: &qbitWrites{}}
	instance, err := rig.deps.InstanceStore.Create(t.Context(), "stub", startListQBittorrent(t, webAPI, rig.writes).URL, "admin", "secret", nil, nil, false, nil)
	require.NoError(t, err)
	require.Equal(t, 1, instance.ID)
	return rig
}

type listedRow struct {
	Hash             string  `json:"hash"`
	SeedingTimeLimit *int64  `json:"seeding_time_limit"`
	Name             *string `json:"name"`
	Size             *int64  `json:"size"`
	Category         *string `json:"category"`
	Tracker          *string `json:"tracker"`
}

type listedTotals struct {
	Total int   `json:"total"`
	Size  int64 `json:"size"`
}

type torrentSearchAnswer struct {
	Torrents []listedRow  `json:"torrents"`
	HasMore  bool         `json:"has_more"`
	Matches  listedTotals `json:"matches"`
}

type countEntryAnswer struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
	Size  int64  `json:"size"`
}

type countGroupAnswer struct {
	Values   []countEntryAnswer `json:"values"`
	Distinct int                `json:"distinct"`
}

type summaryAnswer struct {
	Torrents *[]listedRow `json:"torrents"`
	Matches  listedTotals `json:"matches"`
	Instance struct {
		Total         int                `json:"total"`
		TrackerHealth bool               `json:"tracker_health"`
		Status        []countEntryAnswer `json:"status"`
		Categories    countGroupAnswer   `json:"categories"`
		Tags          countGroupAnswer   `json:"tags"`
		Trackers      countGroupAnswer   `json:"trackers"`
	} `json:"instance"`
}

func rowHashes(rows []listedRow) []string {
	hashes := make([]string, len(rows))
	for i, row := range rows {
		hashes[i] = row.Hash
	}
	return hashes
}

func countOf(t *testing.T, entries []countEntryAnswer, name string) countEntryAnswer {
	t.Helper()
	for _, entry := range entries {
		if entry.Name == name {
			return entry
		}
	}
	t.Fatalf("no count for %q in %v", name, entries)
	return countEntryAnswer{}
}

func TestMCPSearchTorrentsPagesTheRowsOfACategorySortedBySize(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0")
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelRead}))

	first := structured[torrentSearchAnswer](t, callTool(t, session, "search_torrents",
		`{"instance_id":1,"filter":{"categories":["tv"]},"sort":"size","order":"desc","limit":2}`))
	require.Equal(t, standInsFor(t, session, listHashTV2, listHashTV1), rowHashes(first.Torrents))
	require.True(t, first.HasMore)
	require.Equal(t, listedTotals{Total: 3, Size: 900}, first.Matches)
	require.Equal(t, "Show.Beta.S02", *first.Torrents[0].Name)
	require.Equal(t, int64(500), *first.Torrents[0].Size)
	require.Nil(t, first.Torrents[0].Tracker, "a field that the caller did not ask for stays out")

	second := structured[torrentSearchAnswer](t, callTool(t, session, "search_torrents",
		`{"instance_id":1,"filter":{"categories":["tv"]},"sort":"size","order":"desc","limit":2,"page":2}`))
	require.Equal(t, standInsFor(t, session, listHashTV3), rowHashes(second.Torrents))
	require.False(t, second.HasMore)

	picked := structured[torrentSearchAnswer](t, callTool(t, session, "search_torrents",
		`{"instance_id":1,"filter":{"trackers":["two.example.invalid"],"text":"film"},"fields":["tracker"]}`))
	require.Equal(t, standInsFor(t, session, listHashMovie), rowHashes(picked.Torrents))
	require.Nil(t, picked.Torrents[0].Name)
	require.Equal(t, "https://two.example.invalid", *picked.Torrents[0].Tracker, "the tracker comes in Hidden form")
	require.Equal(t, listedTotals{Total: 1, Size: 900}, picked.Matches)

	limits := structured[torrentSearchAnswer](t, callTool(t, session, "search_torrents",
		`{"instance_id":1,"filter":{"categories":["tv","movies"]},"sort":"size","order":"desc","limit":2,"fields":["seeding_time_limit"]}`))
	require.Equal(t, standInsFor(t, session, listHashMovie, listHashTV2), rowHashes(limits.Torrents))
	require.Equal(t, int64(-2), *limits.Torrents[0].SeedingTimeLimit, "the global limit keeps its marker")
	require.Equal(t, int64(86400), *limits.Torrents[1].SeedingTimeLimit, "a limit of one day comes in seconds")

	result := callTool(t, session, "search_torrents", `{"instance_id":1,"limit":101}`)
	require.True(t, result.IsError, "a page holds at most 100 rows")
}

func TestMCPSummarizeTorrentsCountsTheMatchesAndTheInstance(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0")
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelRead}))

	summary := structured[summaryAnswer](t, callTool(t, session, "summarize_torrents", `{"instance_id":1,"filter":{"categories":["tv"],"hide_tags":["old"]}}`))
	require.Nil(t, summary.Torrents)
	require.Equal(t, listedTotals{Total: 2, Size: 400}, summary.Matches)

	instance := summary.Instance
	require.Equal(t, 5, instance.Total)
	require.True(t, instance.TrackerHealth)
	require.Equal(t, countEntryAnswer{Name: "tv", Count: 3, Size: 900}, instance.Categories.Values[0])
	require.Equal(t, countEntryAnswer{Name: "movies", Count: 1, Size: 900}, countOf(t, instance.Categories.Values, "movies"))
	require.Equal(t, countEntryAnswer{Name: "", Count: 1, Size: 50}, countOf(t, instance.Categories.Values, ""))
	require.Equal(t, 3, instance.Categories.Distinct)
	require.Equal(t, 2, countOf(t, instance.Tags.Values, "hd").Count)
	require.Equal(t, 1, countOf(t, instance.Tags.Values, "old").Count)
	require.Equal(t, 3, countOf(t, instance.Trackers.Values, "one.example.invalid").Count)
	require.Equal(t, 2, countOf(t, instance.Trackers.Values, "two.example.invalid").Count)
	require.Equal(t, 1, countOf(t, instance.Status, "errored").Count)
	require.Equal(t, 1, countOf(t, instance.Status, "downloading").Count)
	require.Equal(t, 1, countOf(t, instance.Status, "stopped").Count)
	require.Equal(t, 0, countOf(t, instance.Status, "unregistered").Count)

	for _, status := range instance.Status {
		matches := structured[summaryAnswer](t, callTool(t, session, "summarize_torrents", `{"instance_id":1,"filter":{"status":["`+status.Name+`"]}}`)).Matches
		require.Equal(t, status.Count, matches.Total, "the count of %s equals the torrents that its filter matches", status.Name)
	}
	require.Equal(t, 1, countOf(t, instance.Status, "stalled_seeding").Count)
}

func TestMCPTorrentToolsTellABrokenExpressionFromNoMatch(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0")
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelRead}))

	for _, tool := range []string{"search_torrents", "summarize_torrents"} {
		t.Run(tool, func(t *testing.T) {
			result := callTool(t, session, tool, `{"instance_id":1,"filter":{"expression":"Size >"}}`)
			require.True(t, result.IsError)
			require.Contains(t, toolText(result), "the Expression filter does not compile")

			empty := structured[torrentSearchAnswer](t, callTool(t, session, tool, `{"instance_id":1,"filter":{"expression":"Size > 100000"}}`))
			require.Equal(t, listedTotals{}, empty.Matches)
		})
	}

	rows := structured[torrentSearchAnswer](t, callTool(t, session, "search_torrents", `{"instance_id":1,"filter":{"expression":"Size > 100000"}}`))
	require.NotNil(t, rows.Torrents)
	require.Empty(t, rows.Torrents)
}

func TestMCPHealthCheckPrompt(t *testing.T) {
	rig := newPermissionRig(t)

	session := rig.mcpClient(t, rig.key(t, readPermissions()...))
	listed, err := session.ListPrompts(t.Context(), nil)
	require.NoError(t, err)
	require.Len(t, listed.Prompts, 1)
	require.Equal(t, "health_check", listed.Prompts[0].Name)

	prompt, err := session.GetPrompt(t.Context(), &mcp.GetPromptParams{Name: "health_check"})
	require.NoError(t, err)
	require.Len(t, prompt.Messages, 1)
	text, ok := prompt.Messages[0].Content.(*mcp.TextContent)
	require.True(t, ok)
	for _, step := range []string{"list_instances", "summarize_torrents", "search_torrents", "get_torrent", "errored", "unregistered", "tracker_down", "tracker_error"} {
		require.Contains(t, text.Text, step)
	}

	withoutTorrents := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaInstances, Level: models.LevelRead}))
	_, err = withoutTorrents.GetPrompt(t.Context(), &mcp.GetPromptParams{Name: "health_check"})
	require.Error(t, err, "a key without Torrents: read gets no prompt that needs the torrent tools")
}

func TestMCPTorrentToolsSayWhenAnInstanceReportsNoTrackerHealth(t *testing.T) {
	rig := newTorrentListRig(t, "2.11.2")
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelRead}))

	instance := structured[summaryAnswer](t, callTool(t, session, "summarize_torrents", `{"instance_id":1}`)).Instance
	require.False(t, instance.TrackerHealth)
	for _, status := range instance.Status {
		require.NotContains(t, []string{"unregistered", "tracker_down", "tracker_error"}, status.Name, "a count that qui cannot tell would read as healthy")
	}
	require.Equal(t, 1, countOf(t, instance.Status, "errored").Count)

	for _, tool := range []string{"search_torrents", "summarize_torrents"} {
		result := callTool(t, session, tool, `{"instance_id":1,"filter":{"status":["unregistered"]}}`)
		require.True(t, result.IsError, tool)
		require.Contains(t, toolText(result), "does not report tracker health", tool)
	}
}
