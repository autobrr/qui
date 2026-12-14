// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package infohash

import (
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	v1Lower = "0123456789abcdef0123456789abcdef01234567"
	v2Lower = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
)

func TestParse(t *testing.T) {
	tests := []struct {
		name  string
		input string
		want  string
	}{
		{name: "v1 lower", input: v1Lower, want: v1Lower},
		{name: "v2 mixed with spaces", input: " 0123456789abcdef0123456789ABCDEF0123456789abcdef0123456789AbCdEf ", want: v2Lower},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			h, err := Parse(tt.input)
			require.NoError(t, err)
			assert.Equal(t, tt.want, h.String())
			assert.Equal(t, strings.ToUpper(tt.want), h.Upper())
			assert.Equal(t, len(tt.want) == 64, h.IsV2())
			assert.False(t, h.IsZero())
		})
	}
}

func TestParseRejects(t *testing.T) {
	tests := []struct {
		name  string
		input string
	}{
		{name: "63 characters", input: v2Lower[:63]},
		{name: "non-hex v1", input: "g" + v1Lower[1:]},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			h, err := Parse(tt.input)
			require.ErrorIs(t, err, ErrInvalid)
			assert.True(t, h.IsZero())
		})
	}
}

func TestTorrentID(t *testing.T) {
	v1 := mustParse(t, v1Lower)
	assert.Equal(t, v1, v1.TorrentID())

	v2 := mustParse(t, strings.ToUpper(v2Lower))
	assert.Equal(t, v2Lower[:40], v2.TorrentID().String())
	assert.False(t, v2.TorrentID().IsV2())
}

func TestParseOfALowercaseOrInvalidValueAllocatesNothing(t *testing.T) {
	for _, input := range []string{v2Lower, ""} {
		allocs := testing.AllocsPerRun(100, func() { _, _ = Parse(input) })
		assert.Zero(t, allocs, input)
	}
}

func TestParseAllKeepsAZeroHashForEachInvalidValue(t *testing.T) {
	got := ParseAll([]string{"", strings.ToUpper(v1Lower), "not a hash", v2Lower})
	assert.Equal(t, []Hash{{}, mustParse(t, v1Lower), {}, mustParse(t, v2Lower)}, got)
}

func FuzzParseRoundTrip(f *testing.F) {
	f.Add(v1Lower)
	f.Add(strings.ToUpper(v2Lower))
	f.Add(" abc ")
	f.Fuzz(func(t *testing.T, input string) {
		h, err := Parse(input)
		if err != nil {
			return
		}
		again, err := Parse(h.String())
		require.NoError(t, err)
		assert.Equal(t, h, again)
		upper, err := Parse(h.Upper())
		require.NoError(t, err)
		assert.Equal(t, h, upper)
		assert.Equal(t, strings.ToLower(strings.TrimSpace(input)), h.String())
	})
}

func mustParse(t *testing.T, s string) Hash {
	t.Helper()
	h, err := Parse(s)
	require.NoError(t, err)
	return h
}

func TestIs(t *testing.T) {
	h := mustParse(t, v1Lower)
	assert.True(t, h.Is(" "+strings.ToUpper(v1Lower)+" "))
	assert.False(t, h.Is(v1Lower[:39]+"8"))
	assert.False(t, h.Is(v1Lower+"00"))
	assert.False(t, Hash{}.Is(""))
}

func FuzzParseAcceptsExactlyTrimmedHexOfFortyOrSixtyFourCharacters(f *testing.F) {
	f.Add(v1Lower)
	f.Add(" \t" + strings.ToUpper(v2Lower) + "\n")
	f.Add(v1Lower[:39] + "g")
	f.Add(v1Lower[:39] + "|")
	f.Add(" " + v1Lower + "\u0085")
	f.Add(v2Lower[:63])
	f.Fuzz(func(t *testing.T, input string) {
		trimmed := strings.TrimSpace(input)
		hex := len(trimmed) == 40 || len(trimmed) == 64
		for i := range len(trimmed) {
			hex = hex && strings.IndexByte("0123456789abcdefABCDEF", trimmed[i]) >= 0
		}
		h, err := Parse(input)
		if !hex {
			require.ErrorIs(t, err, ErrInvalid)
			assert.True(t, h.IsZero())
			return
		}
		require.NoError(t, err)
		assert.Equal(t, strings.ToLower(trimmed), h.String())
		assert.Equal(t, len(trimmed) == 64, h.IsV2())
		assert.Equal(t, strings.ToLower(trimmed[:40]), h.TorrentID().String())
		assert.False(t, h.TorrentID().IsV2())
	})
}

func FuzzIsAgreesWithParse(f *testing.F) {
	f.Add(v1Lower, " "+strings.ToUpper(v1Lower))
	f.Add(v2Lower, v2Lower[:40])
	f.Add("", "")
	f.Add(v1Lower, v1Lower[:39]+"K")
	f.Fuzz(func(t *testing.T, a, b string) {
		h, _ := Parse(a)
		other, err := Parse(b)
		assert.Equal(t, !h.IsZero() && err == nil && other == h, h.Is(b))
	})
}

func TestHoldsRun(t *testing.T) {
	for text, want := range map[string]bool{
		v1Lower:                           true,
		strings.ToUpper(v2Lower):          true,
		"/data/x" + v1Lower + "y":         true,
		v1Lower + v1Lower:                 true,
		v1Lower[:39]:                      false,
		v1Lower[:20] + "-" + v1Lower[20:]: false,
		v1Lower[:39] + "g" + v1Lower[:39]: false,
		"Show.S01.1080p.WEB-DL-GRP":       false,
		"":                                false,
	} {
		assert.Equal(t, want, HoldsRun(text), text)
	}
}

func TestCompareHiddenGivesAnOrderThatIsNotTheHashOrder(t *testing.T) {
	hashes := make([]string, 64)
	for i := range hashes {
		hashes[i] = strings.Repeat(string("0123456789abcdef"[i%16]), 39) + string("0123456789abcdef"[i/16])
	}
	slices.Sort(hashes)
	hidden := slices.Clone(hashes)
	slices.SortFunc(hidden, CompareHidden)
	again := slices.Clone(hashes)
	slices.Reverse(again)
	slices.SortFunc(again, Compare(true))
	reversed := slices.Clone(hashes)
	slices.Reverse(reversed)

	assert.Equal(t, hidden, again, "the order holds for this run of the program")
	assert.NotEqual(t, hashes, hidden)
	assert.NotEqual(t, reversed, hidden)
	assert.Equal(t, HiddenOrderKey(v1Lower), HiddenOrderKey(strings.ToUpper(v1Lower)), "upper case is the same torrent")
	assert.Equal(t, hashes, slices.SortedFunc(slices.Values(reversed), Compare(false)))
}
