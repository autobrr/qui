// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"strings"
	"time"

	"github.com/rs/zerolog"

	"github.com/autobrr/qui/pkg/redact"
)

const lineBufferSize = 64 << 10

type lineQuery struct {
	level        zerolog.Level
	byLevel      bool
	text         string
	hidden       standIns
	since, until time.Time
}

func newLineQuery(in readLogsInput, hidden standIns) (lineQuery, error) {
	query := lineQuery{text: strings.ToLower(hidden.hideText(in.Text)), hidden: hidden}
	if in.Level != "" {
		level, err := zerolog.ParseLevel(string(in.Level))
		if err != nil {
			return lineQuery{}, fmt.Errorf("level %q is not one of trace, debug, info, warn or error", in.Level)
		}
		query.level, query.byLevel = level, true
	}
	if in.Since != 0 {
		query.since = time.Unix(in.Since, 0)
	}
	if in.Until != 0 {
		query.until = time.Unix(in.Until, 0)
	}
	if !query.since.IsZero() && !query.until.IsZero() && query.until.Before(query.since) {
		return lineQuery{}, errors.New("until is before since")
	}
	return query, nil
}

func (q lineQuery) filters() bool {
	return q.byLevel || q.text != "" || !q.since.IsZero() || !q.until.IsZero()
}

type logPiece struct {
	text string
	next logCursor
	more bool
}

func (q lineQuery) read(ctx context.Context, body io.Reader, start int64, size int, head []byte) (logPiece, error) {
	lines := bufio.NewReaderSize(body, lineBufferSize)
	var text strings.Builder
	var line logLine
	at := start
	for {
		if err := ctx.Err(); err != nil {
			return logPiece{}, err
		}
		err := line.next(lines)
		ended := errors.Is(err, io.EOF)
		if err != nil && !ended {
			return logPiece{}, err
		}
		if ended && line.cutShort() {
			return logPiece{text: text.String()}, nil
		}
		if line.length > 0 {
			scrubbed, keep := q.pass(line)
			if keep && text.Len() > 0 && text.Len()+len(scrubbed) > size {
				return logPiece{text: text.String(), next: logCursor{offset: at, head: crc32.ChecksumIEEE(head)}, more: true}, nil
			}
			at += line.length
			head = append(head, line.text[:min(len(line.text), headBytes-len(head))]...)
			if keep {
				text.WriteString(scrubbed)
			}
		}
		if ended {
			return logPiece{text: text.String()}, nil
		}
	}
}

type logLine struct {
	text   []byte
	length int64
}

func (l *logLine) cutShort() bool {
	return l.length > 0 && !bytes.HasSuffix(l.text, []byte("\n")) && !jsontext.Value(l.text).IsValid(anyJSON)
}

func (l *logLine) long() bool {
	return l.length > int64(len(l.text))
}

func (l *logLine) next(lines *bufio.Reader) error {
	l.text, l.length = l.text[:0], 0
	for {
		chunk, err := lines.ReadSlice('\n')
		l.length += int64(len(chunk))
		if len(l.text)+len(chunk) <= maxPieceSize {
			l.text = append(l.text, chunk...)
		}
		if !errors.Is(err, bufio.ErrBufferFull) {
			return err
		}
	}
}

type lineHead struct {
	Level string `json:"level"`
	Time  string `json:"time"`
}

func (q lineQuery) pass(line logLine) (string, bool) {
	if line.long() {
		return fmt.Sprintf("[read_logs left out a line of %d bytes, longer than %d]\n", line.length, maxPieceSize), !q.filters()
	}
	if q.text != "" && !redact.HasSecretMarker(line.text) && !q.holds(q.hidden.hideText(string(line.text))) {
		return "", false
	}
	if q.byLevel || !q.since.IsZero() || !q.until.IsZero() {
		var head lineHead
		if json.Unmarshal(line.text, &head, jsontext.AllowDuplicateNames(true), jsontext.AllowInvalidUTF8(true)) != nil {
			return "", false
		}
		if q.byLevel {
			level, err := zerolog.ParseLevel(head.Level)
			if err != nil || level < q.level || level > zerolog.PanicLevel {
				return "", false
			}
		}
		if !q.since.IsZero() || !q.until.IsZero() {
			written, err := time.Parse(time.RFC3339, head.Time)
			if err != nil || written.Before(q.since) || (!q.until.IsZero() && written.After(q.until)) {
				return "", false
			}
		}
	}
	scrubbed := lineInStandInOrder(q.hidden.hideText(scrubLine(line.text)))
	if q.text != "" && !q.holds(scrubbed) {
		return "", false
	}
	return scrubbed, true
}

func (q lineQuery) holds(hidden string) bool {
	return strings.Contains(strings.ToLower(hidden), q.text)
}

func scrubLine(line []byte) string {
	body, ended := bytes.CutSuffix(line, []byte("\n"))
	scrubbed := redact.Text(string(body))
	if ended {
		return scrubbed + "\n"
	}
	return scrubbed
}
