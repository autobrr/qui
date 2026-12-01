// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package redact

import (
	"errors"
	"net/url"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestURLStringRedactsAPasswordInUserinfoThatDoesNotParse(t *testing.T) {
	tests := []struct {
		raw  string
		want string
	}{
		{"http://user:fake pass@a b", "http://user:REDACTED@a b"},
		{"http://us er:fakepass@a b", "http://us er:REDACTED@a b"},
		{"http://user:fake@pass@a b", "http://user:REDACTED@a b"},
		{"http://user:fake/pass@a b/api", "http://user:REDACTED@a b/api"},
		{"http://user:fake?pass@a b", "http://user:REDACTED@a b"},
		{"http://user:fake#pass@a b", "http://user:REDACTED@a b"},
		{"http://user:fake pass@[::1", "http://user:REDACTED@[::1"},
		{"http://user:fake%zzpass@jackett.local", "http://user:REDACTED@jackett.local"},
	}
	for _, tt := range tests {
		t.Run(tt.raw, func(t *testing.T) {
			_, err := url.Parse(tt.raw)
			require.Error(t, err)
			require.Equal(t, tt.want, URLString(tt.raw))

			redacted := URLError(&url.Error{Op: "parse", URL: tt.raw, Err: errors.New("invalid character")}).Error()
			require.Contains(t, redacted, tt.want)
		})
	}
}

func TestURLStringKeepsAnUnparseableURLWithoutUserinfo(t *testing.T) {
	for _, raw := range []string{
		"http://a b",
		"http://[::1",
		"http://a b/Fake.Show.S01E01.1080p.WEB-DL-FAKEGRP.mkv",
		"http://jackett.local:9117/%zz",
		"Fake.Show.S01E01.1080p.WEB-DL-FAKEGRP",
	} {
		t.Run(raw, func(t *testing.T) {
			require.Equal(t, raw, URLString(raw))
		})
	}
}
