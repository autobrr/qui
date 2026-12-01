// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package version

import (
	"testing"

	goversion "github.com/hashicorp/go-version"
)

func offers(t *testing.T, current, tag string) bool {
	t.Helper()
	newer, _, err := (&Checker{}).compareVersions(current, &Release{TagName: tag}, ChannelStable)
	if err != nil {
		t.Fatalf("compareVersions(%q, %q): %v", current, tag, err)
	}
	return newer
}

func parseAll(versions ...string) []*goversion.Version {
	parsed := make([]*goversion.Version, 0, len(versions))
	for _, v := range versions {
		version, err := goversion.NewVersion(v)
		if err != nil {
			return nil
		}
		parsed = append(parsed, version)
	}
	return parsed
}

var compareVersionsSeeds = [][3]string{
	{"v1.2.3", "v1.2.4", "v1.3.0"},
	{"1.2.3-rc1", "1.2.3", "1.2.4-beta"},
	{"1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1"},
	{"1.2", "1.2.0", "1.2.0.0+build"},
	{"v1.10.0", "v1.9.9", "1.10.0+abc"},
}

func FuzzCompareVersionsOrdersStableVersionsAndNeverOffersAStablePrerelease(f *testing.F) {
	for _, seed := range compareVersionsSeeds {
		f.Add(seed[0], seed[1], seed[2])
	}
	f.Fuzz(func(t *testing.T, a, b, c string) {
		parsed := parseAll(a, b, c)
		if parsed == nil {
			return
		}
		if parsed[0].Prerelease() == "" && parsed[1].Prerelease() != "" && offers(t, a, b) {
			t.Fatalf("stable %q offers prerelease %q", a, b)
		}
		for _, v := range parsed {
			if v.Prerelease() != "" {
				return
			}
		}
		if offers(t, a, a) {
			t.Fatalf("%q offers itself as an update", a)
		}
		ab, ba := offers(t, a, b), offers(t, b, a)
		if ab && ba {
			t.Fatalf("%q and %q each offer the other as an update", a, b)
		}
		if parsed[0].Equal(parsed[1]) == (ab || ba) {
			t.Fatalf("%q and %q: equal is %t, but an offer either way is %t", a, b, parsed[0].Equal(parsed[1]), ab || ba)
		}
		if ab && offers(t, b, c) && !offers(t, a, c) {
			t.Fatalf("%q offers %q, which offers %q, but %q does not offer %q", a, b, c, a, c)
		}
	})
}
