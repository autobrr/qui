// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package releases

import (
	"testing"
	"unicode/utf8"
)

func FuzzParserParseKeepsUTF8(f *testing.F) {
	for _, seed := range []string{
		"Movie.2024.1080p.BluRay.x264-G\xe1P",
		"Amelie.2001.1080p.BluRay.x264-G\xe1P.mkv",
		"Movie.\xe1.2024.2160p.BluRay.x265-GROUP.mkv",
		"Show.S01E01.2160p.WEB-DL.DV.HDR10+.H.265-GRP",
		"Show.S01.1080p.WEB.h264-[site]",
		"",
		"\xff",
	} {
		f.Add(seed)
	}
	parser := NewDefaultParser()
	f.Cleanup(parser.Close)
	f.Fuzz(func(t *testing.T, name string) {
		release := parser.Parse(name)
		for field, value := range map[string]string{
			"title":    release.Title,
			"subtitle": release.Subtitle,
			"group":    release.Group,
			"site":     release.Site,
		} {
			if !utf8.ValidString(value) {
				t.Fatalf("%q parses to a %s that is not valid UTF-8: %q", name, field, value)
			}
		}
	})
}
