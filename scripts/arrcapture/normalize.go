// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"bytes"
	"encoding/json/jsontext"
	"fmt"
	"path"
	"regexp"
	"time"
)

const runTime = `"2000-01-01T00:00:00Z"`

var (
	downloadKey = regexp.MustCompile(`([?&](?:amp;)?link=)[^&"<\s]+`)
	jsonTime    = regexp.MustCompile(`"\d{4}-\d\d-\d\dT[0-9:.]+(?:Z|[+-]\d\d:\d\d)"`)
)

func normalize(file string, reply []byte, start time.Time) ([]byte, error) {
	reply = bytes.TrimSpace(reply)
	if path.Ext(file) == ".xml" {
		return append(downloadKey.ReplaceAll(reply, []byte("${1}normalized")), '\n'), nil
	}
	value := jsontext.Value(bytes.Clone(reply))
	if err := value.Indent(jsontext.WithIndent("  ")); err != nil {
		return nil, fmt.Errorf("%s: %w", file, err)
	}
	since := start.Add(-time.Hour)
	out := jsonTime.ReplaceAllFunc(value, func(quoted []byte) []byte {
		t, err := time.Parse(time.RFC3339Nano, string(quoted[1:len(quoted)-1]))
		if err != nil || t.Before(since) {
			return quoted
		}
		return []byte(runTime)
	})
	return append(out, '\n'), nil
}
