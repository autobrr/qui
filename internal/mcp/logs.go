// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"cmp"
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/jsonschema-go/jsonschema"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	defaultPieceSize = 32 << 10
	maxPieceSize     = 8 << 20
)

type levelName string

var levelNames = []any{"trace", "debug", "info", "warn", "error"}

type readLogsInput struct {
	File      string    `json:"file,omitempty" jsonschema:"the name of the log file to read, from the list; leave it out to list the files"`
	Cursor    string    `json:"cursor,omitempty" jsonschema:"the cursor of the previous piece; leave it out to start at the top of the file"`
	PieceSize int       `json:"piece_size,omitzero" jsonschema:"the most bytes of log text in one piece; 32768 when left out, at most 8388608. A line longer than the piece comes whole, and a line over 8388608 bytes is left out with a note"`
	Level     levelName `json:"level,omitempty" jsonschema:"only lines at this level or above"`
	Text      string    `json:"text,omitempty" jsonschema:"only lines that contain this text, in any case"`
	Since     int64     `json:"since,omitzero" jsonschema:"only lines written at or after this time"`
	Until     int64     `json:"until,omitzero" jsonschema:"only lines written at or before this time"`
}

type logFile struct {
	Name     string `json:"name" jsonschema:"the name that read_logs takes"`
	Size     int64  `json:"size" jsonschema:"the size on disk; a zipped file is larger unpacked"`
	Modified int64  `json:"modified" jsonschema:"when qui last wrote to the file"`
	Zipped   bool   `json:"zipped,omitzero"`
}

type readLogsOutput struct {
	Files  []logFile `json:"files,omitempty" jsonschema:"the log files, newest first, when no file was named"`
	Text   string    `json:"text,omitempty" jsonschema:"the lines of this piece, with secrets scrubbed"`
	Cursor string    `json:"cursor,omitempty" jsonschema:"pass it back with the same file and filters for the next piece; absent at the end of the file"`
}

type apiLogFile struct {
	Name      string    `json:"name"`
	SizeBytes int64     `json:"sizeBytes"`
	ModTime   time.Time `json:"modTime"`
}

var readLogsInputSchema = sync.OnceValue(func() *jsonschema.Schema {
	return mustSchema[readLogsInput](map[reflect.Type]*jsonschema.Schema{
		reflect.TypeFor[levelName](): {Type: "string", Enum: levelNames},
	})
})

const (
	routeLogFiles = "GET /logs/files"
	routeLogFile  = "GET /logs/files/{filename}"
)

var readLogsTool = namedTool{
	name:       "read_logs",
	operations: []string{routeLogFiles, routeLogFile},
	add: func(server *sdk.Server, c toolCaller) {
		sdk.AddTool(server, &sdk.Tool{
			Name: c.tool,
			Description: "Lists the log files of qui with their size and date, or reads one of them, also a zipped older one. " +
				"With no filter it gives the whole file in pieces: pass the cursor back for the next piece. " +
				"The level, text, since and until filters give only the lines that match, in pieces too. Secrets in each line are scrubbed.",
			Annotations: readOnly(),
			InputSchema: readLogsInputSchema(),
		}, func(ctx context.Context, _ *sdk.CallToolRequest, in readLogsInput) (*sdk.CallToolResult, readLogsOutput, error) {
			if in.File == "" {
				files, err := listLogFiles(ctx, c)
				return nil, readLogsOutput{Files: files}, err
			}
			out, err := readLogPiece(ctx, c, in)
			return nil, out, err
		})
	},
}

func listLogFiles(ctx context.Context, c toolCaller) ([]logFile, error) {
	var entries []apiLogFile
	if err := c.run(ctx, c.operation(routeLogFiles), request{}, &entries); err != nil {
		return nil, err
	}
	slices.SortFunc(entries, func(a, b apiLogFile) int { return b.ModTime.Compare(a.ModTime) })
	files := make([]logFile, 0, len(entries))
	for _, entry := range entries {
		files = append(files, logFile{
			Name: entry.Name, Size: entry.SizeBytes, Modified: entry.ModTime.Unix(), Zipped: strings.HasSuffix(entry.Name, ".gz"),
		})
	}
	return files, nil
}

func readLogPiece(ctx context.Context, c toolCaller, in readLogsInput) (readLogsOutput, error) {
	size := cmp.Or(in.PieceSize, defaultPieceSize)
	if size < 0 || size > maxPieceSize {
		return readLogsOutput{}, fmt.Errorf("piece_size is %d; give at most %d bytes", in.PieceSize, maxPieceSize)
	}
	at, err := parseLogCursor(in.Cursor)
	if err != nil {
		return readLogsOutput{}, err
	}
	query, err := newLineQuery(in)
	if err != nil {
		return readLogsOutput{}, err
	}

	headSize := min(at.offset, headBytes)
	zipped := strings.HasSuffix(in.File, ".gz")
	changed := fmt.Errorf("%s changed since the cursor, because qui rotated it; list the files and read again", in.File)
	file := pathValues{"filename": in.File}
	var piece logPiece
	read := func(body io.Reader, from int64, head []byte) error {
		if from == 0 {
			head = make([]byte, headSize)
			if _, err := io.ReadFull(body, head); err != nil || crc32.ChecksumIEEE(head) != at.head {
				return changed
			}
			from = headSize
		}
		last := lastByte{}
		if len(head) > 0 {
			last.b = head[len(head)-1]
		}
		if _, err := io.CopyN(&last, body, at.offset-from); err != nil || (at.offset > 0 && last.b != '\n') {
			return changed
		}
		var err error
		piece, err = query.read(ctx, body, at.offset, size, head)
		return err
	}
	if zipped {
		err = c.stream(ctx, c.operation(routeLogFile), file, http.Header{}, func(_ http.Header, body io.Reader) error {
			unpacked, err := gzip.NewReader(body)
			if err != nil {
				return fmt.Errorf("%s does not unpack: %w", in.File, err)
			}
			return read(unpacked, 0, nil)
		})
	} else {
		err = readPlainLog(ctx, c, file, at, changed, read)
	}
	if refused, ok := errors.AsType[refusedError](err); ok && refused.status == http.StatusRequestedRangeNotSatisfiable {
		return readLogsOutput{}, changed
	}
	if err != nil {
		return readLogsOutput{}, err
	}
	out := readLogsOutput{Text: piece.text}
	if piece.more {
		out.Cursor = piece.next.String()
	}
	return out, nil
}

func readPlainLog(ctx context.Context, c toolCaller, file pathValues, at logCursor, changed error, read func(io.Reader, int64, []byte) error) error {
	if at.offset <= headBytes {
		return c.stream(ctx, c.operation(routeLogFile), file, http.Header{}, func(_ http.Header, body io.Reader) error { return read(body, 0, nil) })
	}
	from := at.offset - 1
	ranges := http.Header{"Range": {"bytes=0-" + strconv.Itoa(headBytes-1) + "," + strconv.FormatInt(from, 10) + "-"}}
	return c.stream(ctx, c.operation(routeLogFile), file, ranges, func(answer http.Header, body io.Reader) error {
		mediaType, params, err := mime.ParseMediaType(answer.Get("Content-Type"))
		if err != nil || mediaType != "multipart/byteranges" {
			return changed
		}
		parts := multipart.NewReader(body, params["boundary"])
		headPart, err := parts.NextRawPart()
		if err != nil {
			return changed
		}
		head := make([]byte, headBytes)
		if _, err := io.ReadFull(headPart, head); err != nil || crc32.ChecksumIEEE(head) != at.head {
			return changed
		}
		rest, err := parts.NextRawPart()
		if err != nil {
			return changed
		}
		return read(rest, from, head)
	})
}

type lastByte struct {
	b byte
}

func (l *lastByte) Write(p []byte) (int, error) {
	if len(p) > 0 {
		l.b = p[len(p)-1]
	}
	return len(p), nil
}

const headBytes = 64

type logCursor struct {
	offset int64
	head   uint32
}

func parseLogCursor(text string) (logCursor, error) {
	if text == "" {
		return logCursor{head: crc32.ChecksumIEEE(nil)}, nil
	}
	offset, sum, found := strings.Cut(text, ":")
	parsedOffset, offsetErr := strconv.ParseInt(offset, 10, 64)
	parsedSum, sumErr := strconv.ParseUint(sum, 16, 32)
	if !found || offsetErr != nil || sumErr != nil || parsedOffset < 0 {
		return logCursor{}, fmt.Errorf("cursor %q is not a cursor that read_logs gave", text)
	}
	return logCursor{offset: parsedOffset, head: uint32(parsedSum)}, nil
}

func (c logCursor) String() string {
	return strconv.FormatInt(c.offset, 10) + ":" + strconv.FormatUint(uint64(c.head), 16)
}
