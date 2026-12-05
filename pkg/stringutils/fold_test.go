// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package stringutils

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
)

var foldSamples = []string{
	"",
	"a",
	"Some.Release.Title.S01E02.2160p.WEB-DL-GRPA",
	"some release title s01e02",
	"UPPER.CASE.ONLY",
	"mixed_Case-With[Brackets](And){Braces}",
	"  leading and trailing  ",
	"Bjørnen.Sover.2019.1080p",
	"Æbler.Og.Pærer",
	"Ünïcödé Ñämé",
	"cross-seed, unregistered, permaseed",
	"k",
	"ß",
	"ss",
	"İ",
}

var foldNeedles = []string{"", "s01", "S01", "release", "ø", "æbler", "  ", "grpa", "nomatch", "a", "K", "ẞ", "İ"}

func TestContainsFoldMatchesLowerContains(t *testing.T) {
	for _, haystack := range foldSamples {
		for _, needle := range foldNeedles {
			want := strings.Contains(strings.ToLower(haystack), strings.ToLower(needle))
			assert.Equal(t, want, ContainsFold(haystack, needle), "haystack %q needle %q", haystack, needle)
			assert.Equal(t, want, ContainsFold(haystack, strings.ToUpper(needle)), "haystack %q upper needle %q", haystack, needle)
		}
	}
}

func TestCompareFoldMatchesLowerCompare(t *testing.T) {
	for _, a := range foldSamples {
		for _, b := range foldSamples {
			want := strings.Compare(strings.ToLower(a), strings.ToLower(b))
			assert.Equal(t, want, CompareFold(a, b), "a %q b %q", a, b)
		}
	}

	extra := [][2]string{
		{"abc", "ABCD"}, {"ABCD", "abc"}, {"abc", "abc"}, {"", "a"}, {"a", ""},
		{"Zebra", "apple"}, {"apple", "Zebra"}, {"a", "Æ"}, {"Æ", "a"}, {"æ", "Æ"},
		{"tracker", "Tracker.example"}, {"[b]", "[B]"},
	}
	for _, pair := range extra {
		want := strings.Compare(strings.ToLower(pair[0]), strings.ToLower(pair[1]))
		assert.Equal(t, want, CompareFold(pair[0], pair[1]), "a %q b %q", pair[0], pair[1])
	}
}

func TestHasPrefixSuffixFoldMatchLowerForms(t *testing.T) {
	for _, s := range foldSamples {
		for _, needle := range foldNeedles {
			lower := strings.ToLower(needle)
			assert.Equal(t, strings.HasPrefix(strings.ToLower(s), lower), HasPrefixFold(s, needle), "prefix %q in %q", needle, s)
			assert.Equal(t, strings.HasSuffix(strings.ToLower(s), lower), HasSuffixFold(s, needle), "suffix %q in %q", needle, s)
			assert.Equal(t, strings.HasPrefix(strings.ToLower(s), lower), HasPrefixFold(s, strings.ToUpper(needle)), "upper prefix %q in %q", needle, s)
			assert.Equal(t, strings.HasSuffix(strings.ToLower(s), lower), HasSuffixFold(s, strings.ToUpper(needle)), "upper suffix %q in %q", needle, s)
		}
	}
}

func FuzzFoldMatchesLowerCase(f *testing.F) {
	for _, s := range foldSamples {
		for _, needle := range []string{"", "s01", "K", "ẞ", "\xff"} {
			f.Add(s, needle)
		}
	}
	f.Add("Ab\xffc", "AB")
	f.Add("K", "k")
	f.Fuzz(func(t *testing.T, s, sub string) {
		lowerS, lowerSub := strings.ToLower(s), strings.ToLower(sub)
		assert.Equal(t, strings.Contains(lowerS, lowerSub), ContainsFold(s, sub), "ContainsFold(%q, %q)", s, sub)
		assert.Equal(t, strings.HasPrefix(lowerS, lowerSub), HasPrefixFold(s, sub), "HasPrefixFold(%q, %q)", s, sub)
		assert.Equal(t, strings.HasSuffix(lowerS, lowerSub), HasSuffixFold(s, sub), "HasSuffixFold(%q, %q)", s, sub)
		assert.Equal(t, strings.Compare(lowerS, lowerSub), CompareFold(s, sub), "CompareFold(%q, %q)", s, sub)
	})
}
