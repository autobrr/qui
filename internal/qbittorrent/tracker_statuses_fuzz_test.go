// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"strings"
	"testing"
	"unicode"
	"unicode/utf8"
)

func FuzzTrackerDownVerdictIgnoresAURLToken(f *testing.F) {
	f.Add("", "tracker.down.example.invalid/announce", true, false)
	f.Add("Not working", "tracker.example.invalid/announce?passkey=0123456789abcdef", false, true)
	f.Add("Torrent not registered with this tracker", "unreachable.example.invalid/", true, true)
	f.Add("timed out", "maintenance.example.invalid:8080/announce", false, false)
	f.Add("see https://down.example.invalid/status", "status.example.invalid", true, false)
	f.Fuzz(func(t *testing.T, message, rest string, https, before bool) {
		if !utf8.ValidString(message) || !utf8.ValidString(rest) || strings.ContainsFunc(rest, unicode.IsSpace) {
			t.Skip()
		}
		url := "http://" + rest
		if https {
			url = "https://" + rest
		}
		withURL := message + " " + url
		if before {
			withURL = url + " " + message
		}
		if got, want := TrackerMessageMatchesDown(withURL), TrackerMessageMatchesDown(message); got != want {
			t.Fatalf("down verdict of %q is %t, and of %q without the URL %t", withURL, got, message, want)
		}
	})
}
