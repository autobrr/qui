// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package version

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestChannelOfTellsANightlyBuildFromAStableOne(t *testing.T) {
	for current, want := range map[string]Channel{
		"v1.38.0-nightly.20261201":    ChannelNightly,
		"1.38.0-nightly.20261201.2":   ChannelNightly,
		"v1.37.2":                     ChannelStable,
		"v1.38.0-rc.1":                ChannelStable,
		"0.0.0-dev":                   ChannelStable,
		"not a version":               ChannelStable,
		"v1.38.0-nightlyish.20261201": ChannelStable,
	} {
		require.Equal(t, want, ChannelOf(current), current)
	}
}

func TestNightlyChannelOffersANightlyToAStableBuild(t *testing.T) {
	newer, _, err := (&Checker{}).compareVersions("v1.37.2", &Release{TagName: "v1.38.0-nightly.20261201"}, ChannelNightly)
	require.NoError(t, err)
	require.True(t, newer)

	newer, _, err = (&Checker{}).compareVersions("v1.37.2", &Release{TagName: "v1.38.0-nightly.20261201"}, ChannelStable)
	require.NoError(t, err)
	require.False(t, newer)
}

func TestANightlyMovesToTheStableReleaseOfItsVersion(t *testing.T) {
	require.True(t, offers(t, "v1.38.0-nightly.20261201", "v1.38.0"))
	require.False(t, offers(t, "v1.38.0-nightly.20261201", "v1.37.2"))
}

func TestCheckNewVersionAsksTheMirrorForTheChannel(t *testing.T) {
	var queries, paths []string
	mirror := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		queries = append(queries, r.URL.RawQuery)
		paths = append(paths, r.URL.Path)
		_, _ = w.Write([]byte(`{"tag_name":"v1.38.0-nightly.20261201"}`))
	}))
	t.Cleanup(mirror.Close)

	checker := NewChecker("autobrr", "qui", "qui-test")
	checker.baseURL = mirror.URL

	newer, release, err := checker.CheckNewVersion(t.Context(), "v1.37.2", ChannelNightly)
	require.NoError(t, err)
	require.True(t, newer)
	require.Equal(t, "v1.38.0-nightly.20261201", release.TagName)

	newer, _, err = checker.CheckNewVersion(t.Context(), "v1.37.2", ChannelStable)
	require.NoError(t, err)
	require.False(t, newer)

	require.Equal(t, []string{"channel=nightly", ""}, queries)
	require.Equal(t, []string{"/repos/autobrr/qui/releases/latest", "/repos/autobrr/qui/releases/latest"}, paths)
}
