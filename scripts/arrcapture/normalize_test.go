// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"bytes"
	"strings"
	"testing"
	"time"
)

func TestNormalizeGivesTheSameBytesForRepliesThatDifferOnlyInARunValue(t *testing.T) {
	start := time.Date(2026, 11, 28, 20, 0, 0, 0, time.UTC)
	tests := []struct {
		name   string
		file   string
		first  string
		second string
	}{
		{
			name:   "a time of the run",
			file:   "status.json",
			first:  `{"appName":"Sonarr","startTime":"2026-11-28T20:01:02.1234567Z","buildTime":"2026-11-27T04:00:00Z"}`,
			second: `{"appName":"Sonarr","startTime":"2026-11-28T20:09:59Z","buildTime":"2026-11-27T04:00:00Z"}`,
		},
		{
			name:   "a time of the run in a list",
			file:   "series/1.json",
			first:  `[{"id":1,"added":"2026-11-28T20:03:00Z"}]`,
			second: `[{"id":1,"added":"2026-11-28T20:04:00+00:00"}]`,
		},
		{
			name:   "a generated download key",
			file:   "newznab/1/search.xml",
			first:  `<item><link>http://localhost:9696/1/download?apikey=k&amp;link=QUJDREVG&amp;file=A</link><enclosure url="http://localhost:9696/1/download?link=QUJDREVG&amp;file=A"/></item>`,
			second: `<item><link>http://localhost:9696/1/download?apikey=k&amp;link=WllYV1ZV&amp;file=A</link><enclosure url="http://localhost:9696/1/download?link=WllYV1ZV&amp;file=A"/></item>`,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			first, err := normalize(tc.file, []byte(tc.first), start)
			if err != nil {
				t.Fatal(err)
			}
			second, err := normalize(tc.file, []byte(tc.second), start)
			if err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(first, second) {
				t.Fatalf("normalized replies differ:\n%s\n%s", first, second)
			}
		})
	}
}

func TestNormalizeKeepsTheValuesThatQuiReads(t *testing.T) {
	start := time.Date(2026, 11, 28, 20, 0, 0, 0, time.UTC)
	tests := []struct {
		name  string
		file  string
		reply string
		keep  []string
	}{
		{
			name:  "IDs, an air date, and a build time",
			file:  "parse/A.json",
			reply: `{"series":{"tvdbId":81189,"imdbId":"tt0903747","firstAired":"2008-01-20T00:00:00Z"},"buildTime":"2026-11-27T04:00:00Z"}`,
			keep:  []string{`"tvdbId": 81189`, `"imdbId": "tt0903747"`, `"2008-01-20T00:00:00Z"`, `"2026-11-27T04:00:00Z"`},
		},
		{
			name:  "the file name of a download link",
			file:  "newznab/1/search.xml",
			reply: `<link>http://localhost:9696/1/download?apikey=k&amp;link=QUJD&amp;file=Capture.Show</link>`,
			keep:  []string{`/1/download?apikey=k&amp;link=`, `&amp;file=Capture.Show</link>`},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := normalize(tc.file, []byte(tc.reply), start)
			if err != nil {
				t.Fatal(err)
			}
			for _, want := range tc.keep {
				if !strings.Contains(string(got), want) {
					t.Errorf("normalized reply lost %s:\n%s", want, got)
				}
			}
		})
	}
}
