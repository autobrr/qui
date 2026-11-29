// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package redact

import (
	"cmp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

const minWordSecretLength = 4

type WordReplacer struct {
	words []string
}

func ShortSecretsReplacer(secrets []string) WordReplacer {
	var words []string
	for _, secret := range secrets {
		if length := utf8.RuneCountInString(secret); length >= minWordSecretLength && length < minSecretLength {
			words = append(words, secret)
			words = append(words, jsonEscapedForms(secret)...)
		}
	}
	slices.SortFunc(words, func(a, b string) int {
		return cmp.Or(cmp.Compare(len(b), len(a)), strings.Compare(a, b))
	})
	return WordReplacer{words: slices.Compact(words)}
}

func (r WordReplacer) Replace(s string) string {
	for _, word := range r.words {
		s = replaceWord(s, word)
	}
	return s
}

func replaceWord(s, word string) string {
	var out strings.Builder
	last, from := 0, 0
	for {
		i := strings.Index(s[from:], word)
		if i < 0 {
			break
		}
		start, end := from+i, from+i+len(word)
		if !endsInWord(s[:start]) && !startsWithWord(s[end:]) {
			out.WriteString(s[last:start])
			out.WriteString("REDACTED")
			last, from = end, end
			continue
		}
		from = start + 1
	}
	if out.Len() == 0 {
		return s
	}
	out.WriteString(s[last:])
	return out.String()
}

func endsInWord(s string) bool {
	r, _ := utf8.DecodeLastRuneInString(s)
	return isWordRune(r)
}

func startsWithWord(s string) bool {
	r, _ := utf8.DecodeRuneInString(s)
	return isWordRune(r)
}

func isWordRune(r rune) bool {
	return r == '_' || unicode.IsLetter(r) || unicode.IsDigit(r)
}
