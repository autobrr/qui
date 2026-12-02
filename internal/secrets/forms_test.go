// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package secrets_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/secrets"
)

func TestOrigin(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct{ name, in, want string }{
		{"passkey in the path", "https://tracker.example.invalid/abc123xyz/announce", "https://tracker.example.invalid"},
		{"passkey in the query", "http://tracker.example.invalid/announce?passkey=abc", "http://tracker.example.invalid"},
		{"passkey in the user info", "https://user:abc@tracker.example.invalid/announce", "https://tracker.example.invalid"},
		{"port stays", "udp://tracker.example.invalid:1337/abc/announce", "udp://tracker.example.invalid:1337"},
		{"DHT row stays", "** [DHT] **", "** [DHT] **"},
		{"no scheme can hold a passkey", "tracker.example.invalid/abc/announce", ""},
		{"no host can hold a passkey", "https:///abc/announce", ""},
		{"not a URL can hold a passkey", "https://tracker.example.invalid:abc/announce", ""},
		{"a second pass empties an IPv6 zone", "http://[fe80::1%eth0]:8080", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			require.Equal(t, tc.want, secrets.Origin(tc.in))
		})
	}
}

func TestMagnet(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct{ name, in, want string }{
		{"each tracker keeps its origin", "magnet:?xt=urn:btih:aaa&dn=Show.S01&tr=https%3A%2F%2Ftracker.example.invalid%2Fabc123xyz%2Fannounce&tr=http%3A%2F%2Fq.example.invalid%2Fannounce%3Fpasskey%3Dabc",
			"magnet:?xt=urn%3Abtih%3Aaaa&dn=Show.S01&tr=https%3A%2F%2Ftracker.example.invalid&tr=http%3A%2F%2Fq.example.invalid"},
		{"a web seed and any other part go", "magnet:?xt=urn:btih:aaa&ws=https%3A%2F%2Fseed.example.invalid%2Fabc%2Ffile&xs=https%3A%2F%2Fx.example.invalid%2Fabc", "magnet:?xt=urn%3Abtih%3Aaaa"},
		{"a tracker with no origin goes", "magnet:?xt=urn:btih:aaa&tr=tracker.example.invalid%2Fabc%2Fannounce", "magnet:?xt=urn%3Abtih%3Aaaa"},
		{"not a magnet hides all", "https://tracker.example.invalid/abc/announce", ""},
		{"a broken query hides all", "magnet:?xt=%zz", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			require.Equal(t, tc.want, secrets.Magnet(tc.in))
		})
	}
}

func TestScheme(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct{ in, want string }{
		{"discord://made-up-token@channel", "discord://"},
		{"no scheme at all", ""},
		{"://made-up-token", ""},
	} {
		assert.Equal(t, tc.want, secrets.Scheme(tc.in), tc.in)
	}
}

func TestStandIn(t *testing.T) {
	t.Parallel()
	assert.Equal(t, "https://tracker.example#971a0b65", secrets.StandIn("https://tracker.example/rss/made-up-key"))
}

func TestIsStandIn(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		text string
		want bool
	}{
		{"https://tracker.example#971a0b65", true},
		{"#4538a94a", true},
		{"** [DHT] **#4538a94a", true},
		{"https://tracker.example#971A0B65", false},
		{"https://tracker.example#971a0b6", false},
		{"https://tracker.example#971a0b650", false},
		{"https://tracker.example/rss#971a0b65", false},
		{"https://tracker.example", false},
	} {
		assert.Equal(t, tc.want, secrets.IsStandIn(tc.text), tc.text)
	}
}

func TestHoldsLink(t *testing.T) {
	t.Parallel()
	for _, tt := range []struct {
		text string
		link bool
	}{
		{"//tracker.example/dl/1?passkey=made-up-key", true},
		{"Mirror //tracker.example/dl/1?passkey=made-up-key", true},
		{"Mirror\n//tracker.example/dl/1", true},
		{"https://tracker.example/dl/1?passkey=made-up-key", true},
		{"https://", true},
		{"MAGNET:?xt=urn:btih:made-up", true},
		{`<a href="/dl/1">Download</a>`, true},
		{"Show.S01E01.1080p.WEB-DL-GRP", false},
		{"Show // Part 2", false},
		{"AC/DC - Live 1080p/WEB", false},
		{"Ratio 1:2 at 08:00, Size: 4 GiB", false},
		{"/dl/1?passkey=made-up-key", false},
		{"folder//feed", false},
		{":magnet:?xt=urn:btih:made-up", true},
		{"Mirror //", false},
		{"//", false},
		{"//0tracker.example/dl", true},
		{"//9tracker.example/dl", true},
		{"//atracker.example/dl", true},
		{"//ztracker.example/dl", true},
		{"//Atracker.example/dl", true},
		{"//Ztracker.example/dl", true},
		{"///tracker.example/dl", false},
		{"//:tracker.example/dl", false},
		{"//`tracker.example/dl", false},
		{"//{tracker.example/dl", false},
		{"//@tracker.example/dl", false},
		{"//[2001:db8::1]/dl", true},
		{"//\\tracker.example/dl", false},
		{"(//tracker.example/dl?passkey=made-up-key)", true},
		{"Mirror: \"//tracker.example/dl\"", true},
		{"https://_tracker.example/dl?passkey=made-up-key", true},
		{"//ümlaut.example/dl?passkey=made-up-key", true},
		{"//\x80tracker.example/dl", true},
		{"//\x7ftracker.example/dl", false},
	} {
		assert.Equal(t, tt.link, secrets.HoldsLink(tt.text), tt.text)
	}
}

func TestIsPseudoTrackerLabel(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		value string
		want  bool
	}{
		{"** [DHT] **", true},
		{"** [PeX] **", true},
		{" lsd ", true},
		{"dht.tracker.example", false},
	} {
		assert.Equal(t, tc.want, secrets.IsPseudoTrackerLabel(tc.value), tc.value)
	}
}
