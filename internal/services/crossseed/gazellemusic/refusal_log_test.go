// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package gazellemusic

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"strconv"
	"testing"
	"testing/synctest"
	"time"

	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
)

type refusalLogLine struct {
	Level     string   `json:"level"`
	Message   string   `json:"message"`
	Site      string   `json:"site"`
	Action    string   `json:"action"`
	Cooldown  string   `json:"cooldown"`
	TTL       *float64 `json:"ttl"`
	Balance   *float64 `json:"balance"`
	Total     *float64 `json:"total"`
	Overshoot *float64 `json:"overshoot"`
}

func TestRefusalWritesAWarningWithTheActionAndTheLimiterCounters(t *testing.T) {
	tests := []struct {
		name    string
		host    string
		answer  gazelleAnswer
		request clientRequest
		want    refusalLogLine
	}{
		{
			name:   "Orpheus refusal with its limiter counters",
			host:   "orpheus.network",
			answer: refused("", `{"status":"failure","error":"Rate limit exceeded","info":{"source":"Orpheus","ttl":9,"balance":-1500,"total":61500,"overshoot":1500}}`),
			request: func(ctx context.Context, c *Client) error {
				_, err := c.SearchByFilename(ctx, "Private Album Track")
				return err
			},
			want: refusalLogLine{Site: "orpheus.network", Action: "browse", Cooldown: "9s", TTL: new(9.0), Balance: new(-1500.0), Total: new(61500.0), Overshoot: new(1500.0)},
		},
		{
			name:    "Redacted refusal with no info",
			host:    "redacted.sh",
			answer:  refused("30", ""),
			request: func(ctx context.Context, c *Client) error { return c.CheckKey(ctx) },
			want:    refusalLogLine{Site: "redacted.sh", Action: "index", Cooldown: "30s"},
		},
		{
			name:   "refused download with a counter that is not a number",
			host:   "orpheus.network",
			answer: refused("", `{"status":"failure","error":"Rate limit exceeded","info":{"ttl":"12","balance":"low","total":61500}}`),
			request: func(ctx context.Context, c *Client) error {
				_, err := c.DownloadTorrent(ctx, 1, 0)
				return err
			},
			want: refusalLogLine{Site: "orpheus.network", Action: "download", Cooldown: "12s", TTL: new(12.0), Total: new(61500.0)},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var logs bytes.Buffer
			previous := log.Logger
			log.Logger = zerolog.New(&logs).Level(zerolog.WarnLevel)
			t.Cleanup(func() { log.Logger = previous })
			synctest.Test(t, func(t *testing.T) {
				site := newFakeGazelleSite(t, tt.answer)
				client := site.client(tt.host, NewUnpacedRequestSlots())
				ctx, cancel := context.WithTimeout(t.Context(), 45*time.Second)
				defer cancel()
				_ = tt.request(ctx, client)
			})

			decoder := json.NewDecoder(&logs)
			decoder.DisallowUnknownFields()
			var line refusalLogLine
			if err := decoder.Decode(&line); err != nil {
				t.Fatalf("read the refusal log line from %q: %v", logs.String(), err)
			}
			if decoder.More() {
				t.Fatalf("one refusal wrote more than one line at warn or above")
			}
			tt.want.Level, tt.want.Message = "warn", "gazelle: the site refused a request for its rate limit"
			if !reflect.DeepEqual(line, tt.want) {
				t.Fatalf("the refusal logged %s, want %s", describeRefusalLine(line), describeRefusalLine(tt.want))
			}
		})
	}
}

func describeRefusalLine(line refusalLogLine) string {
	counter := func(value *float64) string {
		if value == nil {
			return "none"
		}
		return strconv.FormatFloat(*value, 'f', -1, 64)
	}
	return fmt.Sprintf("%s %q site=%s action=%s cooldown=%s ttl=%s balance=%s total=%s overshoot=%s", line.Level, line.Message, line.Site, line.Action, line.Cooldown,
		counter(line.TTL), counter(line.Balance), counter(line.Total), counter(line.Overshoot))
}
