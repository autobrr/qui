// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestNameTokens(t *testing.T) {
	tests := []struct {
		name string
		want []nameToken
	}{
		{
			name: "Quiet (Live [Deluxe] 24/44.1) Rivers [WEB] (FLAC)",
			want: []nameToken{
				{text: "QUIET"}, {text: "LIVE", group: 1}, {text: "DELUXE", group: 1}, {text: "24", group: 1},
				{text: "44.1", group: 1}, {text: "RIVERS"}, {text: "WEB", group: 2}, {text: "FLAC", group: 3},
			},
		},
		{
			name: ".5 Vol.2 2.Mix 44. ]Quiet",
			want: []nameToken{{text: "5"}, {text: "VOL"}, {text: "2"}, {text: "2"}, {text: "MIX"}, {text: "44"}, {text: "QUIET"}},
		},
		{
			name: "]Quiet (WEB) 44.",
			want: []nameToken{{text: "QUIET"}, {text: "WEB", group: 1}, {text: "44"}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			require.Equal(t, tt.want, nameTokens(tt.name))
		})
	}
}

func TestReadMusicFormat(t *testing.T) {
	tests := []struct {
		name string
		want musicFormat
	}{
		{name: "[WEB FLAC]", want: musicFormat{codec: "FLAC"}},
		{name: "FLAC (2025)", want: musicFormat{}},
		{name: "Quiet FLAC (WEB 2025)", want: musicFormat{codec: "FLAC"}},
		{name: "Quiet [WEB FLAC 24 bit]", want: musicFormat{codec: "FLAC", bitDepth: 24}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			require.Equal(t, tt.want, readMusicFormat(tt.name))
		})
	}
}
