// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/config"
	qmcp "github.com/autobrr/qui/internal/mcp"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/secrets"
)

const callsPerTestKey = 100

type mcpCaller struct {
	t       *testing.T
	session func() *mcp.ClientSession
	open    *mcp.ClientSession
	calls   int
}

func (rig *permissionRig) mcpCallsBelowTheCeiling(t *testing.T, perms ...models.Permission) *mcpCaller {
	t.Helper()
	return &mcpCaller{t: t, session: func() *mcp.ClientSession { return rig.mcpClient(t, rig.key(t, perms...)) }}
}

func (c *mcpCaller) callContext(ctx context.Context, name, arguments string) (*mcp.CallToolResult, error) {
	c.t.Helper()
	if c.open == nil || c.calls == callsPerTestKey {
		c.open, c.calls = c.session(), 0
	}
	c.calls++
	return c.open.CallTool(ctx, &mcp.CallToolParams{Name: name, Arguments: jsontext.Value(arguments)})
}

func (c *mcpCaller) call(name, arguments string) *mcp.CallToolResult {
	c.t.Helper()
	result, err := c.callContext(c.t.Context(), name, arguments)
	require.NoError(c.t, err, name)
	return result
}

type fakeClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *fakeClock) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

func newCeilingRig(t *testing.T, clock *fakeClock) *permissionRig {
	t.Helper()
	deps, db := newTestDependenciesWithDB(t)
	var err error
	deps.Config, err = config.New(t.TempDir(), "test")
	require.NoError(t, err)
	turnMCPOn(t, deps)
	server := NewServer(deps)
	server.mcpCalls = qmcp.NewCallCeiling(clock.Now)
	router, err := server.Handler()
	require.NoError(t, err)
	srv := httptest.NewServer(router)
	t.Cleanup(srv.Close)
	return &permissionRig{deps: deps, authDB: db, url: srv.URL}
}

func TestMCPCallCeilingRefusesThe121stCallOfAKeyWithinAMinute(t *testing.T) {
	clock := &fakeClock{now: time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)}
	rig := newCeilingRig(t, clock)
	first := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))
	second := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))

	for i := range 120 {
		result := callTool(t, first, "list_instances", `{}`)
		require.False(t, result.IsError, "call %d: %s", i+1, toolText(result))
		if i == 0 {
			clock.advance(20 * time.Second)
		}
	}

	result := callTool(t, first, "list_instances", `{}`)
	require.True(t, result.IsError)
	require.Equal(t, "qui takes at most 120 tool calls a minute from one API key; slow down and wait 40 seconds before the next call", toolText(result))

	result = callTool(t, second, "list_instances", `{}`)
	require.False(t, result.IsError, "a second key keeps its own count: %s", toolText(result))

	clock.advance(40 * time.Second)
	result = callTool(t, first, "list_instances", `{}`)
	require.False(t, result.IsError, "the first call of the minute left the window: %s", toolText(result))
	result = callTool(t, first, "list_instances", `{}`)
	require.True(t, result.IsError, "only the first call left the window")
	require.Contains(t, toolText(result), "wait 20 seconds")

	clock.advance(time.Minute)
	result = callTool(t, first, "list_instances", `{}`)
	require.False(t, result.IsError, "a call after the minute passes: %s", toolText(result))
}

func operationInputFor(t *testing.T, entry qmcp.CatalogEntry) string {
	t.Helper()
	path := map[string]string{}
	for _, param := range routeParam.FindAllString(entry.Route, -1) {
		name := strings.Trim(param, "{}")
		path[name] = "1"
		if value, ok := walkPathValues[name]; ok {
			path[name] = value
		}
	}
	body := ""
	if entry.Method != http.MethodGet {
		body = "{}"
	}
	return readInput(t, entry.Key(), path, nil, body)
}

var mustRefuse = []struct {
	tool, operation, refusal string
}{
	{"write_operation", "POST /instances/{instanceID}/automations", "`save_automation`"},
	{"write_operation", "PUT /instances/{instanceID}/automations/{ruleID}", "`save_automation`"},
	{"write_operation", "PATCH /instances/{instanceID}/preferences", "`set_speed_limits`"},
	{"write_operation", "POST /instances/{instanceID}/alternative-speed-limits/toggle", "`set_speed_limits`"},
	{"write_operation", "POST /instances/{instanceID}/torrents/bulk-action", "`change_torrents`"},
	{"write_operation", "POST /instances/{instanceID}/torrents", "`add_torrent`"},
	{"write_operation", "DELETE /instances/{instanceID}/categories", "deletes run through `delete_operation`"},
	{"write_operation", "DELETE /instances/{instanceID}/torrents/{hash}/trackers", "deletes run through `delete_operation`"},
	{"write_operation", "PUT /instances/{instanceID}/orphan-scan/settings", "deletes run through `delete_operation`"},
	{"run_operation", "POST /instances/{instanceID}/orphan-scan/runs/{runID}/confirm", "deletes run through `delete_operation`"},
	{"run_operation", "POST /instances/{instanceID}/automations/{ruleID}/apply", reasonApplyRule},
	{"delete_operation", "POST /instances/{instanceID}/automations/{ruleID}/apply", reasonApplyRule},
	{"run_operation", "POST /cross-seed/manual/assemble", reasonTorrentFile},
	{"run_operation", "POST /cross-seed/manual/apply", reasonTorrentFile},
	{"write_operation", "POST /cross-seed/apply", reasonTorrentFile},
	{"run_operation", "POST /external-programs/execute", reasonProgram},
	{"write_operation", "POST /instances/{instanceID}/torrent-creator", reasonSharesFile},
	{"run_operation", "POST /instances/{instanceID}/torrent-creator", reasonSharesFile},
	{"write_operation", "PUT /instances/{instanceID}", reasonCredential},
	{"run_operation", "POST /instances/{instanceID}/backups/runs/{runID}/restore", reasonRestore},
	{"delete_operation", "POST /instances/{instanceID}/rss/rules", "deletes nothing; run it through `write_operation`"},
	{"delete_operation", "GET /instances/{instanceID}/categories", "deletes nothing; run it through `read_operation`"},
	{"delete_operation", "POST /instances/{instanceID}/torrents/bulk-action", "`change_torrents` or `delete_torrents`"},
	{"delete_operation", "PUT /instances/{instanceID}", reasonCredential},
	{"delete_operation", "PUT /mcp-settings", reasonMCPSettings},
}

var operationTools = map[models.PermissionLevel]string{
	models.LevelRead:  "read_operation",
	models.LevelRun:   "run_operation",
	models.LevelWrite: "write_operation",
}

func TestMCPOperationToolsRunOnlyThePairsThatTheReachAllows(t *testing.T) {
	entries := map[string]qmcp.CatalogEntry{}
	for _, entry := range storedCatalog(t) {
		entries[entry.Key()] = entry
	}

	t.Run("delete_operation runs nothing while Allow deletes is off", func(t *testing.T) {
		calls := newPermissionRig(t).mcpCallsBelowTheCeiling(t, models.AllPermissions()...)
		for _, entry := range entries {
			if entry.Reach != qmcp.ReachDestructive {
				continue
			}
			result := calls.call("delete_operation", operationInputFor(t, entry))
			require.True(t, result.IsError, "%s ran", entry.Key())
			require.Equal(t, "deletes are turned off in qui's MCP settings", toolText(result), entry.Key())
		}
	})

	rig := newPermissionRig(t, allowMCPDeletes(t))
	calls := rig.mcpCallsBelowTheCeiling(t, models.AllPermissions()...)

	for _, tc := range mustRefuse {
		entry, ok := entries[tc.operation]
		require.True(t, ok, "%s is not in the catalog", tc.operation)
		result := calls.call(tc.tool, operationInputFor(t, entry))
		require.True(t, result.IsError, "%s ran %s: %s", tc.tool, tc.operation, toolText(result))
		require.Contains(t, toolText(result), tc.refusal, "%s %s", tc.tool, tc.operation)
	}

	ran := map[string]int{}
	for _, entry := range entries {
		level := models.LevelRead
		if entry.Permission != nil {
			level = entry.Permission.Level
		}
		for _, tool := range []string{"read_operation", "run_operation", "write_operation", "delete_operation"} {
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			result, err := calls.callContext(ctx, tool, operationInputFor(t, entry))
			cancel()
			allowed := entry.Reach == qmcp.ReachGeneral && operationTools[level] == tool || entry.Reach == qmcp.ReachDestructive && tool == "delete_operation"
			if errors.Is(err, context.DeadlineExceeded) {
				require.True(t, allowed, "%s through %s waited on qui, so the Reach let it pass", entry.Key(), tool)
				ran[tool]++
				continue
			}
			require.NoError(t, err, "%s through %s", entry.Key(), tool)
			text := toolText(result)
			if allowed {
				require.True(t, !result.IsError || strings.HasPrefix(text, "qui answered"), "%s through %s did not reach qui: %s", entry.Key(), tool, text)
				ran[tool]++
				continue
			}
			require.True(t, result.IsError, "%s ran through %s", entry.Key(), tool)
			switch entry.Reach {
			case qmcp.ReachNamedTool:
				require.Contains(t, text, "`"+entry.Tools[0]+"`", entry.Key())
			case qmcp.ReachOffLimits:
				require.Contains(t, text, entry.Reason, entry.Key())
				require.True(t, strings.HasSuffix(entry.Reason, "do this in qui"), entry.Key())
			case qmcp.ReachDestructive:
				require.Contains(t, text, "deletes run through `delete_operation`", entry.Key())
			default:
				require.Contains(t, text, "run it through `"+operationTools[level]+"`", entry.Key())
			}
		}
	}
	require.GreaterOrEqual(t, ran["read_operation"], 80)
	require.GreaterOrEqual(t, ran["run_operation"], 10)
	require.GreaterOrEqual(t, ran["write_operation"], 30)
	require.GreaterOrEqual(t, ran["delete_operation"], 15)
}

const changeRecordProbe = "change record probe"

type changeRecorder struct {
	mu  sync.Mutex
	out *bytes.Buffer
}

var changeRecords = &changeRecorder{}

func (r *changeRecorder) Write(p []byte) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.out == nil {
		return len(p), nil
	}
	return r.out.Write(p)
}

func (r *changeRecorder) record(out *bytes.Buffer) string {
	r.mu.Lock()
	defer r.mu.Unlock()
	previous := r.out
	r.out = out
	if previous == nil {
		return ""
	}
	return previous.String()
}

func changeLines(t *testing.T, fn func()) []string {
	t.Helper()
	changeRecords.record(&bytes.Buffer{})
	log.Info().Msg(changeRecordProbe)
	if !strings.Contains(changeRecords.record(&bytes.Buffer{}), changeRecordProbe) {
		log.Logger = zerolog.New(changeRecords).Level(zerolog.InfoLevel)
	}
	fn()
	var lines []string
	for line := range strings.Lines(changeRecords.record(nil)) {
		if strings.Contains(line, `"message":"MCP client changed qui"`) {
			lines = append(lines, line)
		}
	}
	return lines
}

func TestMCPChangeToolsRecordEachChange(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, newUsedAPIKey(t, rig.authDB, "claude desktop", models.AllPermissions(), nil))
	saveRule := `{"operation":"POST /instances/{instanceID}/rss/rules","path":{"instanceID":1},"body":{"name":"mcp","rule":{"enabled":false,"mustContain":"Show"}}}`

	lines := changeLines(t, func() {
		result := callTool(t, session, "write_operation", saveRule)
		require.False(t, result.IsError, toolText(result))
	})
	require.Len(t, lines, 1)
	for _, field := range []string{`"level":"info"`, `"apiKey":"claude desktop"`, `"tool":"write_operation"`, `"operation":"POST /instances/{instanceID}/rss/rules"`, `"instance":"1"`} {
		require.Contains(t, lines[0], field)
	}

	lines = changeLines(t, func() {
		result := callTool(t, session, "run_operation", `{"operation":"POST /instances/{instanceID}/rss/items/refresh","path":{"instanceID":1},"body":{"itemPath":"Feed"}}`)
		require.False(t, result.IsError, toolText(result))
	})
	require.Len(t, lines, 1)
	require.Contains(t, lines[0], `"tool":"run_operation"`)

	lines = changeLines(t, func() {
		result := callTool(t, session, "write_operation", `{"operation":"POST /dir-scan/directories","path":{"instanceID":2},"body":{"path":"/data/mcp","targetInstanceId":1}}`)
		require.False(t, result.IsError, toolText(result))
	})
	require.Len(t, lines, 1)
	require.NotContains(t, lines[0], `"instance"`, "a path value that the route does not take names no instance")

	require.Empty(t, changeLines(t, func() {
		result := callTool(t, session, "read_operation", `{"operation":"GET /instances/{instanceID}/rss/rules","path":{"instanceID":1}}`)
		require.False(t, result.IsError, toolText(result))
		result = callTool(t, session, "write_operation", `{"operation":"DELETE /instances/{instanceID}/rss/rules/{ruleName}","path":{"instanceID":1,"ruleName":"rule"}}`)
		require.True(t, result.IsError, toolText(result))
		result = callTool(t, session, "write_operation", `{"operation":"POST /instances/{instanceID}/rss/rules","path":{"instanceID":1},"body":"not a rule"}`)
		require.True(t, result.IsError, "qui refuses the body: %s", toolText(result))
	}), "a read, a refusal and a change that qui refused write no line")

	t.Run("without a key, when authentication is disabled", func(t *testing.T) {
		rig := newSecretsRig(t, authDisabled)
		lines := changeLines(t, func() {
			result := callTool(t, rig.mcpClient(t, ""), "write_operation", saveRule)
			require.False(t, result.IsError, toolText(result))
		})
		require.Len(t, lines, 1)
		require.Contains(t, lines[0], `"apiKey":"no API key, authentication is disabled"`)
	})
}

func TestMCPWriteOperationTurnsAStandInBackIntoTheFullValue(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))
	feedKey := rig.plantedValue(t, "RSS feed key")

	fullFeed := "https://rss.example.invalid/rss/" + feedKey + "/feed.xml"
	read := callTool(t, session, "read_operation", `{"operation":"GET /instances/{instanceID}/rss/rules","path":{"instanceID":1}}`)
	rules := structured[struct {
		Answer map[string]struct {
			AffectedFeeds []string `json:"affectedFeeds"`
		} `json:"answer"`
	}](t, read)
	feeds := rules.Answer["rule"].AffectedFeeds
	require.NotEmpty(t, feeds)
	standIn := feeds[0]
	require.Regexp(t, `^https://rss\.example\.invalid#qui-[a-z2-7]{7}$`, standIn, "the MCP client gets the feed as a Stand-in with a mark that only this qui can make")
	require.NotContains(t, standIn, feedKey)
	_, guessable, _ := strings.Cut(secrets.StandIn(fullFeed), "#")
	require.NotContains(t, toolText(read), guessable, "the answer holds the mark that anyone can work out from a guessed feed URL")

	result := callTool(t, session, "write_operation", `{"operation":"POST /instances/{instanceID}/rss/rules","path":{"instanceID":1},`+
		`"body":{"name":"rule","rule":{"enabled":true,"mustContain":"Show","affectedFeeds":["`+standIn+`"]}}}`)
	require.False(t, result.IsError, toolText(result))

	saved, _ := rig.stubRecord()
	require.NotEmpty(t, saved)
	require.Contains(t, saved[len(saved)-1], fullFeed, "qBittorrent gets the full feed URL")
}

func TestMCPRunOperationChecksASeasonPackByReleaseName(t *testing.T) {
	rig := newSecretsRig(t)
	session := rig.mcpClient(t, rig.key(t, models.Permission{Area: models.AreaCrossSeed, Level: models.LevelRun}))

	result := callTool(t, session, "run_operation", `{"operation":"POST /cross-seed/season-pack/check","body":{"torrentName":"Show.S01.1080p.WEB-DL-GRP"}}`)
	require.NotContains(t, toolText(result), "run it through", "the check runs through run_operation")
	require.Contains(t, toolText(result), `{"ready":false,"reason":"disabled"}`, "qui answers the check")

	result = callTool(t, session, "read_operation", `{"operation":"POST /cross-seed/season-pack/check","body":{"torrentName":"Show.S01.1080p.WEB-DL-GRP"}}`)
	require.True(t, result.IsError)
	require.Contains(t, toolText(result), "run it through `run_operation`")
}
