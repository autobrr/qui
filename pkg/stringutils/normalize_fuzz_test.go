// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package stringutils

import (
	"testing"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

func FuzzNormalizeForMatchingTreatsPunctuationLikeSceneNaming(f *testing.F) {
	for _, seed := range [][2]string{
		{"Madame de", "Show"},
		{"CSI", " Miami"},
		{"Re", "Zero"},
		{"Overtake", ""},
		{"Show", "Title"},
		{"", ""},
		{"Amélie", "2001"},
		{"Spider", "Man & Friends"},
		{"\u302e", "\U0001d165"},
	} {
		f.Add(seed[0], seed[1])
	}
	f.Fuzz(func(t *testing.T, a, b string) {
		if !utf8.ValidString(a) || !utf8.ValidString(b) {
			t.Skip()
		}
		spaced := NormalizeForMatching(a + " " + b)
		for _, separator := range []string{".", ",", "-", ":"} {
			if got := NormalizeForMatching(a + separator + b); got != spaced {
				t.Fatalf("%q normalizes to %q, and with a space for %q to %q", a+separator+b, got, separator, spaced)
			}
		}
		if norm.NFKD.String(a+b) != norm.NFKD.String(a)+norm.NFKD.String(b) {
			return
		}
		joined := NormalizeForMatching(a + b)
		for _, mark := range []string{"!", "?"} {
			if got := NormalizeForMatching(a + mark + b); got != joined {
				t.Fatalf("%q normalizes to %q, and without %q to %q", a+mark+b, got, mark, joined)
			}
		}
	})
}
