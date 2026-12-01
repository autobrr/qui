// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package trackericons

import (
	"net/url"
	"slices"
	"strings"
	"testing"
)

func FuzzBaseCandidatesTryTheTrackerOriginThenHTTPSBeforeHTTP(f *testing.F) {
	for _, seed := range [][2]string{
		{"tracker.example", ""},
		{"tracker.example", "https://tracker.example/announce"},
		{"tracker.example", "http://tracker.example/announce"},
		{"tracker.example", "http://announce.example:2710/announce"},
		{"aaa.example", "https://zzz.example/announce"},
		{"tracker.example", "udp://tracker.example:1337/announce"},
		{"tracker.example", "HTTP://Tracker.example/announce"},
		{"https://tracker.example/", "http://other.example/announce"},
		{"", "http://tracker.example/announce"},
	} {
		f.Add(seed[0], seed[1])
	}
	svc := &Service{}
	f.Fuzz(func(t *testing.T, host, trackerURL string) {
		candidates := svc.buildBaseCandidates(host, trackerURL)
		got := make([]string, 0, len(candidates))
		for _, u := range candidates {
			got = append(got, u.String())
		}
		for i, candidate := range got {
			if slices.Contains(got[i+1:], candidate) {
				t.Fatalf("host %q and tracker %q give %q twice in %q", host, trackerURL, candidate, got)
			}
		}
		origin := ""
		if u, err := url.Parse(trackerURL); err == nil && (u.Scheme == "http" || u.Scheme == "https") {
			origin = (&url.URL{Scheme: u.Scheme, Host: u.Host, Path: "/"}).String()
			if at := slices.Index(got, origin); at > 0 {
				t.Fatalf("host %q and tracker %q put the tracker origin %q at %d in %q", host, trackerURL, origin, at, got)
			}
		}
		for i, candidate := range got {
			rest, ok := strings.CutPrefix(candidate, "http://")
			if !ok || candidate == origin {
				continue
			}
			if at := slices.Index(got, "https://"+rest); at > i {
				t.Fatalf("host %q and tracker %q put %q before https at %d in %q", host, trackerURL, candidate, at, got)
			}
		}
	})
}
