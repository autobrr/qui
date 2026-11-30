// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/autobrr/rls"
)

func romanOracle(n int) string {
	ones := []string{"", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"}
	tens := []string{"", "X", "XX", "XXX", "XL", "L", "LX", "LXX", "LXXX", "XC"}
	hundreds := []string{"", "C", "CC", "CCC", "CD", "D", "DC", "DCC", "DCCC", "CM"}
	return strings.Repeat("M", n/1000) + hundreds[n/100%10] + tens[n/10%10] + ones[n%10]
}

func numeralWord(raw string) string {
	var b strings.Builder
	for _, r := range raw {
		if strings.ContainsRune("IVXLCDMivxlcdm", r) && b.Len() < 20 {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func FuzzSeasonNumeralReadersAgree(f *testing.F) {
	f.Add("Kaiju Patrol 100", uint16(3), "IIII", uint8(0), uint16(0), false)
	f.Add("Harbor Brawl", uint16(3), "", uint8(0), uint16(1982), false)
	f.Add("Harbor Brawl", uint16(3), "IC", uint8(1), uint16(1982), false)
	f.Add("Night Shift", uint16(2), "ii", uint8(2), uint16(0), true)
	f.Add("Stone Gate", uint16(10), "VX", uint8(0), uint16(2021), false)
	f.Add("Long Road", uint16(3999), "MMMM", uint8(1), uint16(0), true)
	f.Add("", uint16(4), "IV", uint8(2), uint16(0), false)
	f.Fuzz(func(t *testing.T, title string, seed uint16, raw string, kind uint8, year uint16, lower bool) {
		if !utf8.ValidString(title) {
			t.Skip()
		}
		n := int(seed)%3999 + 1
		numeral := romanOracle(n)
		if lower {
			numeral = strings.ToLower(numeral)
		}
		if got, rest := readTitleNumeral(title + " " + numeral); got != n || rest != strings.TrimSpace(title) {
			t.Fatalf("readTitleNumeral(%q) = (%d, %q), want (%d, %q)", title+" "+numeral, got, rest, n, strings.TrimSpace(title))
		}

		word := numeralWord(raw)
		if word == "" {
			word = numeral
		}
		if got, _ := readTitleNumeral(title + " " + word); got != 0 && !strings.EqualFold(word, romanOracle(got)) {
			t.Fatalf("readTitleNumeral reads the non-canonical numeral %q as %d", word, got)
		}

		release := &rls.Release{Title: title + " " + word, Type: []rls.Type{rls.Movie, rls.Series, rls.Unknown}[int(kind)%3], Year: int(year) % 2100}
		season := inferredSeasonNumeral(release)
		if season == 0 {
			return
		}
		_, rest := readTitleNumeral(release.Title)
		withSeason := *release
		withSeason.Series = season
		if got := titleWithoutSeasonNumeral(&withSeason); got != rest {
			t.Fatalf("%+v reads Season numeral %d, but titleWithoutSeasonNumeral gives %q, want %q", *release, season, got, rest)
		}
		if paired := withTitleNumeralSeason(release, &rls.Release{Series: season}); paired.Series != season {
			t.Fatalf("%+v reads Season numeral %d, but pairs with Series %d", *release, season, paired.Series)
		}
	})
}
