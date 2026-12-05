// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package redact

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestStripURLs(t *testing.T) {
	tests := []struct {
		name  string
		input string
		want  string
	}{
		{
			name:  "unquoted download URL keeps only host",
			input: "failed from http://user:secret@127.0.0.1:9117/dl/fakeindexer/?jackett_apikey=fakekey&t=opaque.",
			want:  "failed from 127.0.0.1:9117.",
		},
		{
			name:  "quoted URL in url.Error keeps only host",
			input: `Get "https://tracker.example.invalid:8443/dl/item.torrent?apikey=fakekey&q=a b": connection refused`,
			want:  `Get "tracker.example.invalid:8443": connection refused`,
		},
		{
			name:  "magnet link is redacted",
			input: "redirected to magnet:?xt=urn:btih:0123456789abcdef&tr=https%3A%2F%2Ftracker.example%2Fsecret",
			want:  "redirected to REDACTED",
		},
		{
			name:  "plain host stays",
			input: "torrent download failed after 4 attempts: HTTP 500 from tracker.example.invalid:9696",
			want:  "torrent download failed after 4 attempts: HTTP 500 from tracker.example.invalid:9696",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.want, StripURLs(tt.input))
		})
	}
}
