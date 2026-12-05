// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package redact

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestShortSecretsReplacerRemovesOnlyWholeWords(t *testing.T) {
	replacer := ShortSecretsReplacer([]string{"p4ss!", "admin", "abc", "root", "sixchr", "longer-secret", `q"ui1`, "pässw"})
	for _, tc := range []struct{ in, want string }{
		{"admin", "REDACTED"},
		{"user admin logged in", "user REDACTED logged in"},
		{"[p4ss!]", "[REDACTED]"},
		{"admin admin", "REDACTED REDACTED"},
		{"administrator", "administrator"},
		{"sysadmin", "sysadmin"},
		{"admin_user", "admin_user"},
		{"admin2", "admin2"},
		{"xadmin admin", "xadmin REDACTED"},
		{"the abc team", "the abc team"},
		{"/root/downloads", "/REDACTED/downloads"},
		{"the sixchr word", "the sixchr word"},
		{"longer-secret", "longer-secret"},
		{`{"password":"q\"ui1"}`, `{"password":"REDACTED"}`},
		{"pässw", "REDACTED"},
		{"äpässw", "äpässw"},
		{"", ""},
	} {
		assert.Equal(t, tc.want, replacer.Replace(tc.in), tc.in)
	}
}
