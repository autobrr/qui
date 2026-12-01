// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package redact

import (
	"errors"
	"fmt"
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
		{"http://user:pw@a b/api?password=left@right-secret", "http://user:REDACTED@a b/api?password=REDACTED"},
		{"http://user:pw@a b/proxy/left@right-secret/announce", "http://user:REDACTED@a b/proxy/REDACTED/announce"},
		{"http://alice@example.com:fake pass@a b", "http://alice@example.com:REDACTED@a b"},
		{"http://user:pw@a b/api?t=search&q=rig@example", "http://user:REDACTED@a b/api?t=search&q=rig@example"},
		{"http://:fake pass@a b", "http://:REDACTED@a b"},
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

func TestURLStringRedactsAQuerySecretWithAnAtSignAfterABadEscape(t *testing.T) {
	tests := []struct {
		raw  string
		want string
	}{
		{"http://host:9117/%zz?password=left@right-secret", "http://host:9117/%zz?password=REDACTED"},
		{"http://host:9117/%zz?apikey=left@right-secret&t=caps", "http://host:9117/%zz?apikey=REDACTED&t=caps"},
	}
	for _, tt := range tests {
		t.Run(tt.raw, func(t *testing.T) {
			_, err := url.Parse(tt.raw)
			require.Error(t, err)
			require.Equal(t, tt.want, URLString(tt.raw))

			redacted := URLError(&url.Error{Op: "parse", URL: tt.raw, Err: errors.New("invalid URL escape")}).Error()
			require.Contains(t, redacted, tt.want)
			require.NotContains(t, redacted, "right-secret")
		})
	}
}

func TestURLStringKeepsAnUnparseableURLWithoutUserinfo(t *testing.T) {
	for _, raw := range []string{
		"http://a b",
		"http://[::1",
		"http://a b/Fake.Show.S01E01.1080p.WEB-DL-FAKEGRP.mkv",
		"http://jackett.local:9117/%zz",
		"http:///Fake%zz:Show@S01E01",
		"Fake.Show.S01E01.1080p.WEB-DL-FAKEGRP",
	} {
		t.Run(raw, func(t *testing.T) {
			require.Equal(t, raw, URLString(raw))
		})
	}
}

func TestStringRedactsAPasswordInAQuotedURLThatDoesNotParse(t *testing.T) {
	raw := "http://rig:fake pass-0000@a b"
	for name, text := range map[string]string{
		"url.Error":  (&url.Error{Op: "parse", URL: raw, Err: errors.New(`invalid character " " in host name`)}).Error(),
		"%q":         fmt.Sprintf("failed to build endpoint: %q", raw),
		"two quoted": fmt.Sprintf("%q and %q", raw, "http://us er:fake@pass@[::1"),
	} {
		t.Run(name, func(t *testing.T) {
			got := String(text)
			for _, secret := range []string{"fake pass", "pass-0000", "fake@pass"} {
				require.NotContains(t, got, secret)
			}
			require.Contains(t, got, `"http://rig:REDACTED@a b"`)
		})
	}
}

func TestStringRedactsAPasswordWithAnEscapeInAQuotedURL(t *testing.T) {
	tests := []struct {
		raw  string
		want string
	}{
		{"http://rig:fake pass\\word@a b", `"http://rig:REDACTED@a b"`},
		{`http://rig:fake pass"word@a b`, `"http://rig:REDACTED@a b"`},
		{"http://rig:fake pass@a b/Fake\\Show", `"http://rig:REDACTED@a b/Fake\\Show"`},
	}
	for _, tt := range tests {
		t.Run(tt.raw, func(t *testing.T) {
			for _, text := range []string{
				fmt.Sprintf("%q", tt.raw),
				(&url.Error{Op: "parse", URL: tt.raw, Err: errors.New(`invalid character " " in host name`)}).Error(),
			} {
				got := String(text)
				require.NotContains(t, got, "fake pass")
				require.NotContains(t, got, "word@")
				require.Contains(t, got, tt.want)
				require.Equal(t, got, String(got))
			}
		})
	}
}

func TestStringRedactsAPasswordInAQuotedURLWithAnInvalidEscape(t *testing.T) {
	text := `fetch "http://rig:fake pass@a b/Fake\qShow": no such host`
	want := `fetch "http://rig:REDACTED@a b/Fake\qShow": no such host`
	require.Equal(t, want, String(text))
	require.Equal(t, want, String(want))
}

func TestStringKeepsQuotedTextWithoutAPassword(t *testing.T) {
	for _, text := range []string{
		`Get "http://127.0.0.1:8080/api?t=caps": EOF`,
		`parse "http://a b": invalid character " " in host name`,
		`added "Fake.Show.S01E01.1080p.WEB-DL-FAKEGRP" to "movies"`,
		`fetch "http://a b/Fake.Show.S01E01.1080p.WEB-DL-FAKEGRP.torrent": no such host`,
		`say "hello world" and "bye"`,
		`fetch "http://a b/Fake\\Show\tS01E01": no such host`,
		`fetch "http://a b/Fake\x01Show": no such host`,
	} {
		t.Run(text, func(t *testing.T) {
			require.Equal(t, text, String(text))
		})
	}
}
