// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"compress/gzip"
	"encoding/json/v2"
	"fmt"
	"hash/crc32"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/pkg/redact"
)

const (
	plainLog  = "qui.log"
	zippedLog = "qui-2026-11-30T22-00-00.000.log.gz"
)

var logFiles = []string{plainLog, zippedLog}

type fixtureLine struct {
	level   string
	at      time.Time
	message string
}

func (l fixtureLine) String() string {
	return fmt.Sprintf(`{"level":%q,"time":%q,"message":%q}`+"\n", l.level, l.at.Format(time.RFC3339), l.message)
}

var logStart = time.Date(2026, 11, 30, 20, 0, 0, 0, time.UTC)

func fixtureLines(count int) []fixtureLine {
	levels := []string{"debug", "info", "info", "warn", "error"}
	messages := []string{"Search run finished", "cross-seed: no match for Copper.Lantern.S01", "Reannounce sent", "Automation rule applied"}
	lines := make([]fixtureLine, count)
	for i := range lines {
		lines[i] = fixtureLine{level: levels[i%len(levels)], at: logStart.Add(time.Duration(i) * time.Minute), message: messages[i%len(messages)] + " #" + strconv.Itoa(i)}
	}
	return lines
}

func joinLines(lines []fixtureLine) string {
	var text strings.Builder
	for _, line := range lines {
		text.WriteString(line.String())
	}
	return text.String()
}

var cutLogLinks = strings.NewReplacer(
	"https://tracker.example.invalid/announce?passkey=REDACTED", "https://tracker.example.invalid/...",
	"https://user:REDACTED@qbit.example.invalid:8080", "https://qbit.example.invalid:8080/...",
)

func scrubbed(text string) string {
	var out strings.Builder
	for line := range strings.SplitAfterSeq(text, "\n") {
		body, ended := strings.CutSuffix(line, "\n")
		out.WriteString(cutLogLinks.Replace(redact.Text(body)))
		if ended {
			out.WriteString("\n")
		}
	}
	return out.String()
}

func writeLogFiles(t *testing.T, dir, text string) {
	t.Helper()
	require.NoError(t, os.WriteFile(filepath.Join(dir, plainLog), []byte(text), 0o600))
	file, err := os.OpenFile(filepath.Join(dir, zippedLog), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	require.NoError(t, err)
	zipped := gzip.NewWriter(file)
	_, err = zipped.Write([]byte(text))
	require.NoError(t, err)
	require.NoError(t, zipped.Close())
	require.NoError(t, file.Close())
}

func logsIn(dir string) func(*Dependencies) {
	return func(deps *Dependencies) {
		deps.Config.Config.LogPath = filepath.Join(dir, plainLog)
	}
}

type logsRig struct {
	*permissionRig
	dir   string
	calls *mcpCaller
}

func newLogsRig(t *testing.T, text string) *logsRig {
	t.Helper()
	dir := t.TempDir()
	writeLogFiles(t, dir, text)
	rig := newPermissionRig(t, logsIn(dir))
	return &logsRig{permissionRig: rig, dir: dir, calls: rig.mcpCallsBelowTheCeiling(t, models.Permission{Area: models.AreaLogs, Level: models.LevelRead})}
}

type readLogsAnswer struct {
	Files []struct {
		Name     string `json:"name"`
		Size     int64  `json:"size"`
		Modified int64  `json:"modified"`
		Zipped   bool   `json:"zipped"`
	} `json:"files"`
	Text   string `json:"text"`
	Cursor string `json:"cursor"`
}

func readLogs(t *testing.T, calls *mcpCaller, arguments string) readLogsAnswer {
	t.Helper()
	result := calls.call("read_logs", arguments)
	require.False(t, result.IsError, toolText(result))
	raw, err := json.Marshal(result.StructuredContent)
	require.NoError(t, err)
	var answer readLogsAnswer
	require.NoError(t, json.Unmarshal(raw, &answer))
	return answer
}

func readLogsRefused(t *testing.T, calls *mcpCaller, arguments string) string {
	t.Helper()
	result := calls.call("read_logs", arguments)
	require.True(t, result.IsError, "read_logs %s answered %s", arguments, toolText(result))
	return toolText(result)
}

func readAllPieces(t *testing.T, calls *mcpCaller, file string, arguments string) (string, int) {
	t.Helper()
	var text strings.Builder
	cursor, pieces := "", 0
	for {
		answer := readLogs(t, calls, fmt.Sprintf(`{"file":%q,"cursor":%q%s}`, file, cursor, arguments))
		text.WriteString(answer.Text)
		pieces++
		if answer.Cursor == "" {
			return text.String(), pieces
		}
		require.NotEqual(t, cursor, answer.Cursor)
		require.Less(t, pieces, 2000, "the cursors of %s never reach its end", file)
		cursor = answer.Cursor
	}
}

func TestMCPReadLogsListsEveryLogFile(t *testing.T) {
	rig := newLogsRig(t, joinLines(fixtureLines(10)))
	older := time.Date(2026, 11, 30, 22, 0, 0, 0, time.UTC)
	newer := older.Add(2 * time.Hour)
	require.NoError(t, os.Chtimes(filepath.Join(rig.dir, zippedLog), older, older))
	require.NoError(t, os.Chtimes(filepath.Join(rig.dir, plainLog), newer, newer))
	require.NoError(t, os.WriteFile(filepath.Join(rig.dir, "notes.txt"), []byte("not a log"), 0o600))

	answer := readLogs(t, rig.calls, `{}`)
	require.Len(t, answer.Files, 2)
	for i, want := range []struct {
		name     string
		modified time.Time
		zipped   bool
	}{{plainLog, newer, false}, {zippedLog, older, true}} {
		info, err := os.Stat(filepath.Join(rig.dir, want.name))
		require.NoError(t, err)
		got := answer.Files[i]
		require.Equal(t, want.name, got.Name)
		require.Equal(t, info.Size(), got.Size)
		require.Equal(t, want.modified.Unix(), got.Modified)
		require.Equal(t, want.zipped, got.Zipped)
	}
}

func TestMCPReadLogsJoinsPiecesToTheScrubbedFile(t *testing.T) {
	lines := fixtureLines(600)
	lines[17].message = "Failed to fetch https://tracker.example.invalid/announce?passkey=QUIPLANTEDlogpasskey"
	text := joinLines(lines) + `{"level":"info","message":"a last line with no newline"}`
	rig := newLogsRig(t, text)
	want := scrubbed(text)
	require.NotEqual(t, want, text)
	require.Contains(t, want, "Failed to fetch https://tracker.example.invalid/...")

	for _, file := range logFiles {
		t.Run(file, func(t *testing.T) {
			whole, pieces := readAllPieces(t, rig.calls, file, `,"piece_size":1000`)
			require.Equal(t, want, whole)
			require.Greater(t, pieces, len(text)/1000)

			first := readLogs(t, rig.calls, fmt.Sprintf(`{"file":%q}`, file))
			require.LessOrEqual(t, len(first.Text), 32<<10)
			require.Greater(t, len(first.Text), 32<<10-200)
			require.True(t, strings.HasPrefix(want, first.Text))
			require.True(t, strings.HasSuffix(first.Text, "\n"))

			whole, pieces = readAllPieces(t, rig.calls, file, `,"piece_size":8388608`)
			require.Equal(t, want, whole)
			require.Equal(t, 1, pieces)
		})
	}

	t.Run("a piece above 8 MB", func(t *testing.T) {
		require.Contains(t, readLogsRefused(t, rig.calls, `{"file":"qui.log","piece_size":8388609}`), "at most 8388608")
	})
}

func TestMCPReadLogsFilters(t *testing.T) {
	lines := fixtureLines(400)
	unlisted := "a line that is not JSON and names cross-seed\n" + `{"time":"2026-11-30T21:00:00Z","message":"a line with no level names cross-seed"}` + "\n"
	rig := newLogsRig(t, joinLines(lines)+unlisted)
	since, until := logStart.Add(100*time.Minute), logStart.Add(150*time.Minute)

	for _, tc := range []struct {
		name      string
		arguments string
		keep      func(fixtureLine) bool
		extra     string
	}{
		{"level", `"level":"warn"`, func(l fixtureLine) bool { return l.level == "warn" || l.level == "error" }, ""},
		{"text", `"text":"CROSS-SEED"`, func(l fixtureLine) bool { return strings.Contains(l.message, "cross-seed") }, unlisted},
		{"time range", fmt.Sprintf(`"since":%d,"until":%d`, since.Unix(), until.Unix()), func(l fixtureLine) bool { return !l.at.Before(since) && !l.at.After(until) }, ""},
		{"all three", fmt.Sprintf(`"level":"error","text":"automation","since":%d`, since.Unix()), func(l fixtureLine) bool {
			return l.level == "error" && strings.Contains(l.message, "Automation") && !l.at.Before(since)
		}, ""},
	} {
		want := joinLines(slices.DeleteFunc(slices.Clone(lines), func(l fixtureLine) bool { return !tc.keep(l) })) + tc.extra
		for _, file := range logFiles {
			t.Run(tc.name+"/"+file, func(t *testing.T) {
				require.NotEmpty(t, want)
				got, _ := readAllPieces(t, rig.calls, file, `,"piece_size":500,`+tc.arguments)
				require.Equal(t, want, got)
			})
		}
	}
}

func TestMCPReadLogsScrubsAPlantedSecret(t *testing.T) {
	planted := []string{"QUIPLANTEDquerypasskey", "QUIPLANTEDjsonapikey", "QUIPLANTEDbearertoken", "QUIPLANTEDurlpassword"}
	text := joinLines(fixtureLines(5)) +
		`{"level":"error","time":"2026-11-30T21:00:00Z","message":"announce failed: Get \"https://tracker.example.invalid/announce?passkey=` + planted[0] + `\": EOF"}` + "\n" +
		`{"level":"debug","time":"2026-11-30T21:00:01Z","indexer":{"apikey":"` + planted[1] + `"},"message":"indexer saved"}` + "\n" +
		`{"level":"trace","time":"2026-11-30T21:00:02Z","message":"request Authorization: Bearer ` + planted[2] + `"}` + "\n" +
		`{"level":"warn","time":"2026-11-30T21:00:03Z","message":"cannot reach https://user:` + planted[3] + `@qbit.example.invalid:8080"}` + "\n"
	rig := newLogsRig(t, text)

	for _, file := range logFiles {
		t.Run(file, func(t *testing.T) {
			got := readLogs(t, rig.calls, fmt.Sprintf(`{"file":%q}`, file)).Text
			require.Equal(t, scrubbed(text), got)
			for _, secret := range planted {
				require.NotContains(t, got, secret)
				require.Empty(t, readLogs(t, rig.calls, fmt.Sprintf(`{"file":%q,"text":%q}`, file, secret)).Text, "a text search finds %s", secret)
			}
			found := readLogs(t, rig.calls, fmt.Sprintf(`{"file":%q,"text":"announce failed"}`, file)).Text
			require.Equal(t, scrubbed(strings.SplitAfter(text, "\n")[5]), found)
			for _, cut := range []string{"passkey=redacted", "/announce", "announce?"} {
				require.Empty(t, readLogs(t, rig.calls, fmt.Sprintf(`{"file":%q,"text":%q}`, file, cut)).Text, "a text search finds %s, which the MCP client does not get", cut)
			}
		})
	}
}

func forgedCursor(file, text string, offset int) string {
	var rotation uint32
	if file == plainLog {
		rotation = crc32.ChecksumIEEE([]byte(strings.TrimSuffix(zippedLog, ".gz")))
	}
	return strconv.Itoa(offset) + ":" + strconv.FormatUint(uint64(crc32.ChecksumIEEE([]byte(text[:min(offset, 64)]))), 16) + ":" + strconv.FormatUint(uint64(rotation), 16)
}

func TestMCPReadLogsGivesNoSecretForACursorAtAnyOffset(t *testing.T) {
	planted := []string{"QUIPLANTEDforgedapikey", "QUIPLANTEDforgedpasskey"}
	text := joinLines(fixtureLines(1)) +
		`{"level":"debug","time":"2026-11-30T21:00:01Z","indexer":{"apikey":"` + planted[0] + `"},"message":"indexer saved"}` + "\n" +
		`{"level":"error","time":"2026-11-30T21:00:02Z","message":"Get https://tracker.example.invalid/announce?passkey=` + planted[1] + ` failed"}` + "\n" +
		joinLines(fixtureLines(2)[1:])
	rig := newLogsRig(t, text)
	lineStarts := map[int]bool{0: true}
	for i, b := range []byte(text) {
		if b == '\n' {
			lineStarts[i+1] = true
		}
	}

	for _, file := range logFiles {
		t.Run(file, func(t *testing.T) {
			for offset := range len(text) {
				result := rig.calls.call("read_logs", fmt.Sprintf(`{"file":%q,"cursor":%q}`, file, forgedCursor(file, text, offset)))
				answer := toolText(result)
				for _, secret := range planted {
					require.NotContains(t, answer, secret, "a cursor at offset %d gives the secret", offset)
				}
				if lineStarts[offset] {
					require.False(t, result.IsError, "a cursor at the line start %d is refused: %s", offset, answer)
				}
			}
		})
	}
}

func TestMCPReadLogsRefusesAFileOutsideTheLogFolder(t *testing.T) {
	rig := newLogsRig(t, joinLines(fixtureLines(5)))
	outside := filepath.Join(filepath.Dir(rig.dir), "outside.log")
	require.NoError(t, os.WriteFile(outside, []byte("QUIPLANTEDoutside\n"), 0o600))
	t.Cleanup(func() { _ = os.Remove(outside) })

	require.Equal(t, joinLines(fixtureLines(5)), readLogs(t, rig.calls, `{"file":"qui.log"}`).Text)
	for _, name := range []string{"../outside.log", `..\outside.log`, outside, `C:\Windows\win.ini`, `\\server\share\outside.log`, ".."} {
		t.Run(name, func(t *testing.T) {
			require.NotContains(t, readLogsRefused(t, rig.calls, fmt.Sprintf(`{"file":%q}`, name)), "QUIPLANTED")
		})
	}
}

func sameLengthMessages(lines []fixtureLine) []fixtureLine {
	for i := range lines {
		lines[i].message = "Copy groups keep the last map of every instance while the search run goes on"
	}
	return lines
}

func TestMCPReadLogsRefusesACursorFromBeforeARotation(t *testing.T) {
	for _, tc := range []struct {
		name  string
		old   []fixtureLine
		lines []fixtureLine
		later time.Duration
	}{
		{"the new file is longer than the cursor", fixtureLines(200), fixtureLines(400), 24 * time.Hour},
		{"the new file is shorter than the cursor", fixtureLines(200), fixtureLines(3), 24 * time.Hour},
		{"only the timestamps changed", sameLengthMessages(fixtureLines(200)), sameLengthMessages(fixtureLines(400)), 24 * time.Hour},
		{"the new file starts with the same lines", fixtureLines(200), fixtureLines(400), 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rig := newLogsRig(t, joinLines(tc.old))
			cursor := readLogs(t, rig.calls, `{"file":"qui.log","piece_size":1000}`).Cursor
			require.NotEmpty(t, cursor)
			require.NotEmpty(t, readLogs(t, rig.calls, fmt.Sprintf(`{"file":"qui.log","cursor":%q}`, cursor)).Text)

			rotated := tc.lines
			for i := range rotated {
				rotated[i].at = rotated[i].at.Add(tc.later)
			}
			require.NoError(t, os.Rename(filepath.Join(rig.dir, plainLog), filepath.Join(rig.dir, "qui-2026-12-01T22-00-00.000.log")))
			require.NoError(t, os.WriteFile(filepath.Join(rig.dir, plainLog), []byte(joinLines(rotated)), 0o600))

			require.Contains(t, readLogsRefused(t, rig.calls, fmt.Sprintf(`{"file":"qui.log","cursor":%q}`, cursor)), "qui.log changed since the cursor")
		})
	}
}

func TestMCPReadLogsCursorGoesOnWhenTheFileGrows(t *testing.T) {
	lines := fixtureLines(300)
	rig := newLogsRig(t, joinLines(lines[:200]))
	first := readLogs(t, rig.calls, `{"file":"qui.log","piece_size":1000}`)
	require.NotEmpty(t, first.Cursor)

	file, err := os.OpenFile(filepath.Join(rig.dir, plainLog), os.O_APPEND|os.O_WRONLY, 0o600)
	require.NoError(t, err)
	_, err = file.WriteString(joinLines(lines[200:]))
	require.NoError(t, err)
	require.NoError(t, file.Close())

	text, cursor := first.Text, first.Cursor
	for cursor != "" {
		answer := readLogs(t, rig.calls, fmt.Sprintf(`{"file":"qui.log","piece_size":1000,"cursor":%q}`, cursor))
		text, cursor = text+answer.Text, answer.Cursor
	}
	require.Equal(t, scrubbed(joinLines(lines)), text)
}

func TestMCPReadLogsLeavesOutALineOver8MB(t *testing.T) {
	long := `{"level":"debug","time":"2026-11-30T21:00:00Z","message":"` + strings.Repeat("x", 8<<20-20) + `","api_key":"QUIPLANTEDlonglinekey"}` + "\n"
	before, after := joinLines(fixtureLines(3)), joinLines(fixtureLines(4)[3:])
	rig := newLogsRig(t, before+long+after)

	for _, file := range logFiles {
		t.Run(file, func(t *testing.T) {
			got, _ := readAllPieces(t, rig.calls, file, `,"piece_size":8388608`)
			require.Equal(t, before+fmt.Sprintf("[read_logs left out a line of %d bytes, longer than 8388608]\n", len(long))+after, got)
			filtered, _ := readAllPieces(t, rig.calls, file, `,"piece_size":8388608,"level":"debug"`)
			require.Equal(t, before+after, filtered)
		})
	}
}

func TestMCPReadLogsNeedsLogsRead(t *testing.T) {
	rig := newPermissionRig(t)
	var everyOther []models.Permission
	for _, perm := range models.AllPermissions() {
		if perm.Area != models.AreaLogs {
			everyOther = append(everyOther, perm)
		}
	}
	session := rig.mcpClient(t, rig.key(t, everyOther...))
	require.NotContains(t, toolNames(t, session), "read_logs")
	_, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "read_logs", Arguments: map[string]any{}})
	require.ErrorContains(t, err, "read_logs")
}

func TestMCPReadLogsMemoryDoesNotGrowWithTheFile(t *testing.T) {
	line := fixtureLine{level: "info", at: logStart, message: strings.Repeat("Search run finished for Copper.Lantern.S01 ", 4)}.String()
	allocated := func(size int) map[string]uint64 {
		text := strings.Repeat(line, size/len(line))
		rig := newLogsRig(t, text)
		readOnce := func(file string) uint64 {
			arguments := fmt.Sprintf(`{"file":%q,"cursor":%q}`, file, forgedCursor(file, text, len(text)-40*len(line)))
			readLogs(t, rig.calls, arguments)
			runtime.GC()
			var before, after runtime.MemStats
			runtime.ReadMemStats(&before)
			answer := readLogs(t, rig.calls, arguments)
			runtime.ReadMemStats(&after)
			require.Len(t, answer.Text, 40*len(line))
			return after.TotalAlloc - before.TotalAlloc
		}
		return map[string]uint64{plainLog: readOnce(plainLog), zippedLog: readOnce(zippedLog)}
	}

	small, large := allocated(256<<10), allocated(32<<20)
	for _, file := range logFiles {
		require.Less(t, large[file], small[file]+4<<20, "%s: one piece of a 256 KiB file allocates %d bytes, of a 32 MiB file %d bytes", file, small[file], large[file])
	}
}

func (rig *secretsRig) writeLogWithSecrets(t *testing.T, dir string) {
	t.Helper()
	passkey := rig.plant("log announce passkey", shownToNobody)
	apiKey := rig.plant("log indexer API key", shownToNobody)
	writeLogFiles(t, dir, joinLines(fixtureLines(3))+
		`{"level":"error","time":"2026-11-30T21:00:00Z","message":"announce failed: Get \"https://tracker.example.invalid/announce?passkey=`+passkey+`\": EOF"}`+"\n"+
		`{"level":"debug","time":"2026-11-30T21:00:01Z","indexer":{"apikey":"`+apiKey+`"},"message":"indexer saved"}`+"\n")
}
