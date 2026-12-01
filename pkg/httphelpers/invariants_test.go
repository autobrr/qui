// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package httphelpers

import (
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"unicode/utf8"

	"golang.org/x/net/http/httpguts"
)

func TestHostAllowlistAllowsLocalHostsOnEveryPort(t *testing.T) {
	t.Parallel()

	list, err := NewHostAllowlist([]string{"qui.example.org", "localhost", "127.0.0.1", "::1"})
	if err != nil {
		t.Fatalf("NewHostAllowlist error = %v", err)
	}
	for _, host := range []string{"qui.example.org", "QUI.Example.org.", "localhost", "127.0.0.1", "[::1]", "[::ffff:127.0.0.1]"} {
		if !list.Allows(host) {
			t.Errorf("Allows(%q) = false, want true", host)
		}
		for port := range 1 << 16 {
			withPort := host + ":" + strconv.Itoa(port)
			if !list.Allows(withPort) {
				t.Fatalf("Allows(%q) = false, want true", withPort)
			}
		}
		for _, bad := range []string{host + ":", host + ":65536", host + ":-1", host + ":80:80"} {
			if list.Allows(bad) {
				t.Errorf("Allows(%q) = true, want false", bad)
			}
		}
	}
}

func isASCII(s string) bool {
	for i := range len(s) {
		if s[i] >= utf8.RuneSelf {
			return false
		}
	}
	return true
}

func referenceHost(raw string) (string, bool) {
	u, err := url.Parse("http://" + raw + "/")
	if err != nil || u.Host != raw || u.User != nil {
		return "", false
	}
	if port := u.Port(); port != "" {
		if _, err := strconv.ParseUint(port, 10, 16); err != nil {
			return "", false
		}
	} else if strings.HasSuffix(raw, ":") {
		return "", false
	}
	return strings.TrimSuffix(strings.ToLower(u.Hostname()), "."), true
}

func FuzzHostAllowlistAllowsOnlyListedHosts(f *testing.F) {
	f.Add("example.com", "example.com:8080")
	f.Add("example.com", "evil.com")
	f.Add("example.com", "example.com.evil.com")
	f.Add("*.example.com", "a.b.example.com")
	f.Add("*.example.com", "example.com")
	f.Add("*.example.com", "evilexample.com")
	f.Add("::1", "[::1]:7476")
	f.Add("::ffff:192.0.2.1", "192.0.2.1")
	f.Add("192.0.2.1", "[::ffff:192.0.2.1]:80")
	f.Add("example.com", "example.com:80@evil.com")
	f.Add("EXAMPLE.com.", "example.COM")

	f.Fuzz(func(t *testing.T, entry, host string) {
		list, err := NewHostAllowlist([]string{entry})
		allowed := err == nil && list.Allows(host)
		if !allowed || !isASCII(entry) || !isASCII(host) || !httpguts.ValidHostHeader(host) {
			return
		}

		name, ok := referenceHost(host)
		if !ok {
			t.Fatalf("Allows(%q) = true for a Host that is not host[:port]", host)
		}
		want, wildcard := strings.CutPrefix(strings.TrimSpace(entry), "*.")
		want = strings.TrimSuffix(strings.ToLower(strings.Trim(want, "[]")), ".")

		nameAddr, nameErr := netip.ParseAddr(strings.Trim(name, "[]"))
		wantAddr, wantErr := netip.ParseAddr(want)
		switch {
		case wildcard:
			if nameErr == nil || !strings.HasSuffix(name, "."+want) {
				t.Fatalf("entry %q allows %q", entry, host)
			}
		case nameErr == nil && wantErr == nil:
			if nameAddr.Unmap() != wantAddr.Unmap() {
				t.Fatalf("entry %q allows %q", entry, host)
			}
		default:
			if name != want {
				t.Fatalf("entry %q allows %q", entry, host)
			}
		}
	})
}

func FuzzNormalizeBasePathAgreesAcrossCallers(f *testing.F) {
	f.Add("", "abc")
	f.Add("/", "abc")
	f.Add("qui", "abc")
	f.Add(" /qui/ ", "abc")
	f.Add("/qui /", "abc")
	f.Add("///", "abc")
	f.Add("/a//b/", "k")

	f.Fuzz(func(t *testing.T, raw, apiKey string) {
		base := NormalizeBasePath(raw)
		if base != "" && (!strings.HasPrefix(base, "/") || strings.HasSuffix(base, "/")) {
			t.Fatalf("NormalizeBasePath(%q) = %q, want empty or /x without a trailing slash", raw, base)
		}
		configured := base + "/"
		if again := NormalizeBasePath(configured); again != base {
			t.Fatalf("NormalizeBasePath(%q) = %q, but the stored %q normalizes to %q", raw, base, configured, again)
		}
		suffix := "/proxy/" + apiKey
		joined := JoinBasePath(base, suffix)
		if joined != base+suffix {
			t.Fatalf("JoinBasePath(%q, %q) = %q, want %q", base, suffix, joined, base+suffix)
		}
	})
}
