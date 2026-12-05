// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package redact

import (
	"errors"
	"net/url"
	"slices"
	"strings"
	"testing"
	"unicode/utf8"
)

func assertSecondPassRedactsNothingMore(t *testing.T, name string, redact func(string) string, s string) {
	t.Helper()
	once := redact(s)
	twice := redact(once)
	if strings.Count(twice, "REDACTED") > strings.Count(once, "REDACTED") {
		t.Fatalf("%s(%q) = %q still holds a value that a second pass redacts: %q", name, s, once, twice)
	}
}

var urlStringSecondPassSeeds = []string{
	"http://127.0.0.1/api?apikey=abcdef123456&t=caps",
	"magnet:?xt=urn:btih:abc&tr=https%3A%2F%2F127.0.0.1%2Fannounce%3Fpasskey%3Dabcdef123456",
	"http://user:pw@127.0.0.1/proxy/abcdef/abcdef0123456789abcdef0123456789/x",
	"not a url",
	"0 ?ApikeY=\x00",
}

func FuzzURLStringSecondPassRedactsNothingMoreInAParseableURL(f *testing.F) {
	for _, seed := range urlStringSecondPassSeeds {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, s string) {
		if _, err := url.Parse(s); err != nil {
			return
		}
		assertSecondPassRedactsNothingMore(t, "URLString", URLString, s)
	})
}

func FuzzStringSecondPassRedactsNothingMore(f *testing.F) {
	for _, seed := range []string{
		`Get "http://127.0.0.1/api?apikey=abcdef123456": EOF`,
		"token=abc passkey=def http://u:p@127.0.0.1/x",
		`parse "http://rig:fake pass@a b": invalid character " " in host name`,
		"http://:%@/000000000000000000000000",
		`parse "http://rig:fake pass\\word@a b": invalid character " " in host name`,
	} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, s string) {
		assertSecondPassRedactsNothingMore(t, "String", String, s)
	})
}

func FuzzTextSecondPassRedactsNothingMore(f *testing.F) {
	for _, seed := range []string{
		`{"apiKey":"abc123def","password": "hunter22","user":"bob","retries":3}`,
		`{"message":"body {\"apiKey\":\"ab\\\\cd\",\"authToken\":12345678}"}`,
		"password: hunter22\nSessionSecret: s3cr3t-v4lue, user: bob\nX-Api-Key: abcdef123",
		`Authorization: Digest username="alice", realm="test", response="abcdef123456"`,
	} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, s string) {
		assertSecondPassRedactsNothingMore(t, "Text", Text, s)
	})
}

func secretFromBytes(raw string, minLength int) string {
	const alphabet = "abcdef0123456789"
	var b strings.Builder
	for i := range min(len(raw), 64) {
		b.WriteByte(alphabet[raw[i]%16])
	}
	secret := "a" + b.String()
	for len(secret) < minLength {
		secret += "b"
	}
	return secret
}

func caseVariant(s string, mask uint16) string {
	out := []byte(s)
	for i := range out {
		if mask&(1<<(i%16)) != 0 && 'a' <= out[i] && out[i] <= 'z' {
			out[i] -= 'a' - 'A'
		}
	}
	return string(out)
}

func FuzzURLStringRemovesASecretInEachKnownPosition(f *testing.F) {
	f.Add("deadbeef01", uint8(0), uint8(2), uint16(0xffff), "t", "caps", uint8(1), true, "api")
	f.Add("deadbeef01", uint8(1), uint8(0), uint16(0), "", "", uint8(0), false, "")
	f.Add("deadbeef01deadbeef01deadbeef01", uint8(2), uint8(0), uint16(0), "id", "1", uint8(0), false, "announce")
	f.Add("deadbeef01", uint8(3), uint8(0), uint16(0), "", "", uint8(0), false, "api/v2")
	f.Add("deadbeef01", uint8(4), uint8(6), uint16(5), "xt", "urn:btih:abc", uint8(0), true, "")
	f.Fuzz(func(t *testing.T, seed string, where, keyIndex uint8, keyCase uint16, otherKey, otherValue string, position uint8, repeat bool, path string) {
		secret := secretFromBytes(seed, 6)
		pathPart := "/" + url.PathEscape(path)
		userinfo := ""
		pairs := []string{url.QueryEscape(otherKey) + "=" + url.QueryEscape(otherValue)}
		inserted := 1
		switch where % 5 {
		case 0:
			pair := caseVariant(sensitiveParams[int(keyIndex)%len(sensitiveParams)], keyCase) + "=" + secret
			at := int(position) % (len(pairs) + 1)
			pairs = append(pairs[:at], append([]string{pair}, pairs[at:]...)...)
			if repeat {
				pairs = append(pairs, pair)
				inserted++
			}
		case 1:
			userinfo = "user:" + secret + "@"
		case 2:
			secret = secretFromBytes(seed, 24)
			pathPart += "/" + secret + "/announce"
		case 3:
			pathPart = "/proxy/" + secret + pathPart
		case 4:
			nested := "https://127.0.0.1/announce?" + caseVariant(sensitiveParams[int(keyIndex)%len(sensitiveParams)], keyCase) + "=" + secret
			pairs = append(pairs, "tr="+url.QueryEscape(nested))
		}
		raw := "http://" + userinfo + "127.0.0.1:8080" + pathPart + "?" + strings.Join(pairs, "&")
		if strings.Count(raw, secret) != inserted {
			t.Skip()
		}
		for name, got := range map[string]string{
			"URLString": URLString(raw),
			"String":    String(`Get "` + raw + `": EOF`),
			"Text":      Text(`{"level":"warn","error":"Get \"` + raw + `\": EOF"}`),
			"URLError":  URLError(&url.Error{Op: "Get", URL: raw, Err: errors.New("EOF")}).Error(),
		} {
			if strings.Contains(got, secret) {
				t.Fatalf("%s of %q = %q still holds %q", name, raw, got, secret)
			}
		}
	})
}

var unparsedUserinfoSeparators = []string{"", " ", "@", "%zz", ":"}

var unparsedUserinfoUsers = []string{"user", "us er", "", "alice@example.com"}

var unparsedUserinfoHosts = []string{"a b", "[::1", "127.0.0.1:8080", "a b/Fake.Show.S01E01.1080p.WEB-DL-FAKEGRP"}

func FuzzURLStringRemovesAPasswordFromUserinfo(f *testing.F) {
	f.Add("deadbeef01", "cafebabe02", uint8(1), uint8(0), uint8(0))
	f.Add("deadbeef01", "cafebabe02", uint8(2), uint8(1), uint8(1))
	f.Add("deadbeef01", "cafebabe02", uint8(0), uint8(2), uint8(2))
	f.Add("deadbeef01", "cafebabe02", uint8(6), uint8(0), uint8(3))
	f.Fuzz(func(t *testing.T, leftSeed, rightSeed string, separator, user, host uint8) {
		left := secretFromBytes(leftSeed, 6)
		right := secretFromBytes(rightSeed, 6)
		password := left + unparsedUserinfoSeparators[int(separator)%len(unparsedUserinfoSeparators)] + right
		raw := "http://" + unparsedUserinfoUsers[int(user)%len(unparsedUserinfoUsers)] + ":" + password + "@" + unparsedUserinfoHosts[int(host)%len(unparsedUserinfoHosts)]
		for name, got := range map[string]string{
			"URLString": URLString(raw),
			"URLError":  URLError(&url.Error{Op: "parse", URL: raw, Err: errors.New("invalid")}).Error(),
		} {
			for _, part := range []string{left, right} {
				if strings.Contains(got, part) {
					t.Fatalf("%s of %q = %q still holds %q", name, raw, got, part)
				}
			}
		}
	})
}

func FuzzTextKeepsTextWithoutASecretMarker(f *testing.F) {
	for _, seed := range []string{
		"cross-seed search found 3 results for Fake.Show.S01E01.1080p.WEB-DL-FAKEGRP",
		`{"level":"info","message":"added 2 torrents","count":2}`,
		"user: bob, path=/data/downloads; size 12 GiB",
		"keyless: value",
		"paſsword=hunter2",
		"\u212Aey: hunter2",
		"MAGNET:?xt=urn:btih:abc&tr=udp://tracker.example.invalid?PassKey=hunter2",
	} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, s string) {
		if HasSecretMarker([]byte(s)) {
			return
		}
		if got := String(s); got != s {
			t.Fatalf("String(%q) = %q, but the text holds no secret marker", s, got)
		}
		if got := Text(s); got != s {
			t.Fatalf("Text(%q) = %q, but the text holds no secret marker", s, got)
		}
	})
}

func splitSecrets(joined string) []string {
	return strings.Split(joined, "\n")
}

func FuzzSecretsRemovesEachSecretThatSharesNoLetterWithTheMarker(f *testing.F) {
	f.Add("cfg dump: <<s3ss10n-s3cr3t>>|pw=hunter22|s3ss10n;abc stays", "s3ss10n-s3cr3t\ns3ss10n\nabc\n\nhunter22")
	f.Add(`{"body":"pa<ss>word","detail":"login failed: abc\"defghi"}`, "pa<ss>word\nabc\"defghi")
	f.Add("xxabcdefgh", "abcdef\nbcdefgh")
	f.Fuzz(func(t *testing.T, s, joined string) {
		secrets := splitSecrets(joined)
		got := Secrets(s, secrets)
		var forms []string
		for _, secret := range secrets {
			if utf8.RuneCountInString(secret) < minSecretLength {
				continue
			}
			forms = append(forms, secret)
			forms = append(forms, jsonEscapedForms(secret)...)
		}
		if !slices.ContainsFunc(forms, func(form string) bool { return strings.Contains(s, form) }) && got != s {
			t.Fatalf("Secrets(%q, %q) = %q, but the text holds none of the secrets", s, secrets, got)
		}
		for _, form := range forms {
			if strings.ContainsAny(form, "REDACT") {
				continue
			}
			if strings.Contains(got, form) {
				t.Fatalf("Secrets(%q, %q) = %q still holds %q", s, secrets, got, form)
			}
		}
	})
}

func holdsWholeWord(s, word string) bool {
	for from := 0; ; {
		i := strings.Index(s[from:], word)
		if i < 0 {
			return false
		}
		start, end := from+i, from+i+len(word)
		if !endsInWord(s[:start]) && !startsWithWord(s[end:]) {
			return true
		}
		from = start + 1
	}
}

func FuzzShortSecretsReplacerLeavesNoWholeWord(f *testing.F) {
	f.Add("user admin logged in as root at /root/downloads", "admin\nroot\nabc")
	f.Add(`{"password":"q\"ui1"}`, "q\"ui1")
	f.Add("ab.ab.ab", "ab.ab")
	f.Fuzz(func(t *testing.T, s, joined string) {
		secrets := splitSecrets(joined)
		got := ShortSecretsReplacer(secrets).Replace(s)
		for _, secret := range secrets {
			if n := utf8.RuneCountInString(secret); n < minWordSecretLength || n >= minSecretLength {
				continue
			}
			for _, form := range append([]string{secret}, jsonEscapedForms(secret)...) {
				if holdsWholeWord(got, form) {
					t.Fatalf("ShortSecretsReplacer(%q).Replace(%q) = %q still holds the word %q", secrets, s, got, form)
				}
			}
		}
	})
}
