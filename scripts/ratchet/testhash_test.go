// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestCountTestHashes(t *testing.T) {
	tests := []struct {
		name string
		src  string
		want int
	}{
		{"short hashes of torrents, as in #5368", `var torrents = []qbt.Torrent{{Hash: "h1", Category: "tv"}, {Hash: "h2", Category: "tv"}}`, 2},
		{"labels as hashes, as in #5366", `var torrents = []qbt.Torrent{{Hash: "daily-1a", Name: "Harbor.Tonight.2025.03.10.1080p.WEB-DL.H.264-GRP"}}`, 1},
		{"a list given to a request field, as in #5230", `func TestX(t *testing.T) { req.TargetHashes = []string{"e01", "full"} }`, 2},
		{"a local", `func TestX(t *testing.T) { hash := "abc123"; _ = hash }`, 1},
		{"a list in a declaration", `var hashes = []string{"a", "b", "c"}`, 3},
		{"a key of a JSON body", `var body = map[string]any{"hash": "h1", "infohash_v2": "zz"}`, 2},
		{"both versions of a hybrid torrent", `var torrent = qbt.Torrent{InfohashV1: "v1", InfohashV2: "v2"}`, 2},
		{"39 hex characters", `var torrent = qbt.Torrent{Hash: "abcdef0123456789abcdef0123456789abcdef0"}`, 1},
		{"40 hex characters", `var torrent = qbt.Torrent{Hash: "abcdef0123456789abcdef0123456789abcdef01"}`, 0},
		{"64 hex characters in upper case", `var torrent = qbt.Torrent{InfohashV2: "ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789"}`, 0},
		{"a built hash", `var torrent = qbt.Torrent{Hash: strings.Repeat("a", 40), InfohashV2: fmt.Sprintf("%064x", 7)}`, 0},
		{"no hash", `var torrent = qbt.Torrent{Hash: ""}`, 0},
		{"a string under a name that says it is no hash", `func TestX(t *testing.T) { notHex := "zz"; _ = qbt.Torrent{Hash: notHex} }`, 0},
		{"the hash of an API key", `var key = models.APIKey{KeyHash: "abc", PasswordHash: "def"}`, 0},
		{"a sentence", `const noHash = "cannot test HASH"`, 0},
		{"the keys of a map from hash, as in #5367", `var mapping = ValidatedTrackerMapping{HashToDomains: map[string]map[string]struct{}{"h1": {"tracker.example.invalid": {}}}}`, 1},
		{"the keys of a map by hash", `var filesByHash = map[string]qbt.TorrentFiles{"h1": nil, "abcdef0123456789abcdef0123456789abcdef01": nil}`, 1},
		{"the keys of a map under another name, which the counter does not read", `var schedules = map[string]ScheduledDelete{"aaaa": {}}`, 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			n, err := countTestHashes("x_test.go", []byte("package x\n"+tt.src+"\n"))
			require.NoError(t, err)
			assert.Equal(t, tt.want, n)
		})
	}
}
