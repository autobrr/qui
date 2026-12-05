// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"strings"
	"testing"

	"github.com/autobrr/rls"

	"github.com/autobrr/qui/pkg/stringutils"
)

func titleWords(raw string) []string {
	words := strings.FieldsFunc(raw, func(r rune) bool {
		return (r < 'a' || r > 'z') && (r < 'A' || r > 'Z') && (r < '0' || r > '9')
	})
	return words[:min(len(words), 6)]
}

func punctuateTitle(words []string, marks []byte) string {
	apostrophes := []string{"'", "’", "‘", "`"}
	separators := []string{" ", ".", "-"}
	var b strings.Builder
	for i, word := range words {
		var mark byte
		if i < len(marks) {
			mark = marks[i]
		}
		if mark&1 != 0 && len(word) > 1 {
			word = word[:len(word)-1] + apostrophes[int(mark>>4)%len(apostrophes)] + word[len(word)-1:]
		}
		b.WriteString(word)
		if i == len(words)-1 {
			break
		}
		if mark&2 != 0 {
			b.WriteString(":")
		}
		b.WriteString(separators[int(mark>>2)%len(separators)])
	}
	return b.String()
}

func FuzzTitlePunctuationNeverAddsATitleDifference(f *testing.F) {
	f.Add("Bobs Diner", []byte{0x01})
	f.Add("Lab Files Miami", []byte{0x02, 0x00})
	f.Add("Spider Kid Returns", []byte{0x08, 0x04})
	f.Add("Kings Road", []byte{0x13, 0x08})
	f.Add("Night Owls", []byte{0x21, 0x00})
	f.Add("Harbor", []byte{0x00})
	f.Fuzz(func(t *testing.T, raw string, marks []byte) {
		words := titleWords(raw)
		if len(words) == 0 {
			return
		}
		plain := strings.Join(words, " ")
		punctuated := punctuateTitle(words, marks)
		m := matcher{stringNormalizer: stringutils.NewDefaultNormalizer()}
		for _, series := range []int{0, 1} {
			plainRelease := &rls.Release{Title: plain, Series: series}
			punctuatedRelease := &rls.Release{Title: punctuated, Series: series}
			for _, pair := range [][2]*rls.Release{{plainRelease, punctuatedRelease}, {punctuatedRelease, plainRelease}} {
				if comparison := m.strictCompare(pair[0], pair[1], false); comparison.differences.has(differenceTitle) || comparison.differences.has(differenceEmptyTitle) {
					t.Fatalf("title %q against %q (Series %d): %s", pair[0].Title, pair[1].Title, series, comparison.reason())
				}
			}
		}
	})
}
