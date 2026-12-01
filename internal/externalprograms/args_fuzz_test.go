// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package externalprograms

import (
	"slices"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/autobrr/qui/internal/models"
)

func FuzzQuotedArgumentsStayWhole(f *testing.F) {
	for _, seed := range [][2]string{
		{"/mnt/my files/{name}|--flag|it's", "Some Movie 2020"},
		{"--path|/data/torrents", "x"},
		{"a b c", "a b c"},
		{"{content_path}| ", "/data/with space"},
		{"", ""},
	} {
		f.Add(seed[0], seed[1])
	}
	f.Fuzz(func(t *testing.T, joined, value string) {
		if !utf8.ValidString(joined) {
			t.Skip()
		}
		var want, quoted []string
		for arg := range strings.SplitSeq(joined, "|") {
			if arg == "" || strings.ContainsAny(arg, `"{}`) {
				continue
			}
			want = append(want, arg)
			quoted = append(quoted, `"`+arg+`"`)
		}
		want = append(want, value)
		quoted = append(quoted, `"{content_path}"`)

		got := BuildArguments(strings.Join(quoted, " "), map[string]string{"content_path": value})
		if !slices.Equal(got, want) {
			t.Fatalf("template %q with content_path %q gives %q, want %q", strings.Join(quoted, " "), value, got, want)
		}
	})
}

func FuzzPathMappingsMatchWholeComponentsInAnyOrder(f *testing.F) {
	for _, seed := range []struct {
		path, from, to string
	}{
		{"/data/torrents/movie", "/data|/data/torrents", "/mnt|/srv"},
		{"/database/file", "/data", "/mnt"},
		{`D:\Downloads\x`, `D:\Downloads|D:\`, `/mnt/d|/mnt`},
		{"/data/", "/data/", "/mnt/"},
		{"/data", "/data|/", "/mnt|/root"},
		{"/media/tv", "/media/tv/|/media", "/x|/y"},
	} {
		f.Add(seed.path, seed.from, seed.to)
	}
	f.Fuzz(func(t *testing.T, path, from, to string) {
		froms, tos := strings.Split(from, "|"), strings.Split(to, "|")
		var mappings []models.PathMapping
		for i, from := range froms {
			if i >= len(tos) || slices.ContainsFunc(mappings, func(m models.PathMapping) bool { return m.From == from }) {
				continue
			}
			mappings = append(mappings, models.PathMapping{From: from, To: tos[i]})
		}
		got := ApplyPathMappings(path, mappings)
		for range len(mappings) {
			mappings = append(mappings[1:], mappings[0])
			if rotated := ApplyPathMappings(path, mappings); rotated != got {
				t.Fatalf("%q maps to %q, and with the mappings %v to %q", path, got, mappings, rotated)
			}
		}
		slices.Reverse(mappings)
		if reversed := ApplyPathMappings(path, mappings); reversed != got {
			t.Fatalf("%q maps to %q, and with the mappings %v to %q", path, got, mappings, reversed)
		}

		atBoundary := slices.ContainsFunc(mappings, func(m models.PathMapping) bool {
			rest, ok := strings.CutPrefix(path, m.From)
			return ok && m.From != "" && m.To != "" &&
				(rest == "" || strings.HasSuffix(m.From, "/") || strings.HasSuffix(m.From, `\`) || rest[0] == '/' || rest[0] == '\\')
		})
		if !atBoundary && got != path {
			t.Fatalf("%q maps to %q, but no mapping in %v ends at a path separator of it", path, got, mappings)
		}
	})
}
