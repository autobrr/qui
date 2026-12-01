// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"slices"
	"strings"
	"testing"

	"github.com/autobrr/rls"

	"github.com/autobrr/qui/pkg/stringutils"
)

type tagFamily struct {
	spellings []string
	caseFixed bool
}

var codecFamilies = []tagFamily{
	{spellings: []string{"AVC", "x264", "H.264", "H264", "avc", "h.264"}},
	{spellings: []string{"HEVC", "x265", "H.265", "H265", "hevc", "h265"}},
	{spellings: []string{"VP9", "vp9"}},
	{spellings: []string{"AV1", "av1"}},
	{spellings: []string{"XviD", "XVID"}},
}

var hdrFamilies = []tagFamily{
	{spellings: []string{"DV", "DoVi", "Dolby.Vision", "Dolby Vision", "DOLBY-VISION", "dolby_vision"}},
	{spellings: []string{"HDR10+", "HDR10Plus", "HDR10P", "HDR.10P", "hdr10-plus", "HDR10.Plus"}},
	{spellings: []string{"HDR10", "HDR.10", "hdr10", "HDR-10"}},
	{spellings: []string{"HDR"}, caseFixed: true},
	{spellings: []string{"HLG", "hlg"}},
}

func spellTags(families []tagFamily, picks []byte) (spelled, canonical []string) {
	for i := 0; i+1 < min(len(picks), 16); i += 2 {
		family := families[int(picks[i])%len(families)]
		spelling := family.spellings[int(picks[i+1]&0x7f)%len(family.spellings)]
		if picks[i+1]&0x80 != 0 && !family.caseFixed {
			spelling = strings.ToLower(spelling)
		}
		spelled = append(spelled, spelling)
		if !slices.Contains(canonical, family.spellings[0]) {
			canonical = append(canonical, family.spellings[0])
		}
	}
	return spelled, canonical
}

func tagAliasRelease(codec, hdr []string) *rls.Release {
	return &rls.Release{Title: "Harbor Lights", Series: 1, Source: "WEB-DL", Resolution: "2160p", Group: "NOGRP", Codec: codec, HDR: hdr}
}

func FuzzCodecAliasesNeverChangeTheCodecKeyOrTheMatch(f *testing.F) {
	f.Add([]byte{0, 1})
	f.Add([]byte{1, 3})
	f.Add([]byte{0, 2, 0, 1})
	f.Add([]byte{1, 0, 1, 1, 0, 0})
	f.Add([]byte{2, 0x81, 3, 0, 4, 1})
	f.Add([]byte{4, 0})
	f.Fuzz(func(t *testing.T, picks []byte) {
		spelled, canonical := spellTags(codecFamilies, picks)
		if got, want := joinNormalizedCodecSlice(spelled), joinNormalizedCodecSlice(canonical); got != want {
			t.Fatalf("codec key of %q = %q, of %q = %q", spelled, got, canonical, want)
		}
		if len(spelled) == 0 {
			return
		}
		m := matcher{stringNormalizer: stringutils.NewDefaultNormalizer()}
		if comparison := m.strictCompare(tagAliasRelease(spelled, nil), tagAliasRelease(canonical, nil), false); !comparison.matched() {
			t.Fatalf("codecs %q do not match %q: %s", spelled, canonical, comparison.reason())
		}
	})
}

func FuzzHDRAliasesNeverChangeTheHDRKeyOrTheMatch(f *testing.F) {
	f.Add([]byte{0, 1})
	f.Add([]byte{0, 3, 2, 0})
	f.Add([]byte{1, 1})
	f.Add([]byte{1, 3, 2, 1})
	f.Add([]byte{3, 0, 1, 5})
	f.Add([]byte{4, 0x81, 0, 0x82, 0, 0})
	f.Add([]byte{2, 2})
	f.Fuzz(func(t *testing.T, picks []byte) {
		spelled, canonical := spellTags(hdrFamilies, picks)
		if got, want := joinNormalizedHDRSlice(spelled), joinNormalizedHDRSlice(canonical); got != want {
			t.Fatalf("HDR key of %q = %q, of %q = %q", spelled, got, canonical, want)
		}
		if len(spelled) == 0 {
			return
		}
		m := matcher{stringNormalizer: stringutils.NewDefaultNormalizer()}
		if comparison := m.strictCompare(tagAliasRelease([]string{"HEVC"}, spelled), tagAliasRelease([]string{"HEVC"}, canonical), false); !comparison.matched() {
			t.Fatalf("HDR %q does not match %q: %s", spelled, canonical, comparison.reason())
		}
	})
}
