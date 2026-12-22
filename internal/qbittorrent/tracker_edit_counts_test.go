// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestATrackerEditMovesTheTrackerCountsOfTheEditedTorrentsOnly(t *testing.T) {
	t.Parallel()
	const (
		oldURL = "https://old.example.invalid/announce"
		newURL = "https://new.example.invalid/announce"
	)
	for name, tc := range map[string]struct {
		urls TrackerURLs
		want map[string]int
	}{
		"edit a tracker":                       {TrackerURLs{Old: oldURL, New: newURL}, map[string]int{"old.example.invalid": 1, "new.example.invalid": 1}},
		"edit a tracker within its own domain": {TrackerURLs{Old: oldURL, New: "https://old.example.invalid/other"}, map[string]int{"old.example.invalid": 2}},
		"add a tracker":                        {TrackerURLs{Added: []string{" " + newURL + " "}}, map[string]int{"old.example.invalid": 2, "new.example.invalid": 1}},
		"remove a tracker":                     {TrackerURLs{Removed: []string{oldURL}}, map[string]int{"old.example.invalid": 1}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			sm := NewSyncManager(nil, nil)
			mapping := newValidatedTrackerMapping()
			for _, hash := range []string{hashA, hashB} {
				mapping.HashToDomains[hash] = map[string]struct{}{"old.example.invalid": {}}
			}
			mapping.DomainToHashes["old.example.invalid"] = map[string]struct{}{hashA: {}, hashB: {}}
			sm.setValidatedTrackerMapping(1, mapping)

			sm.editTrackers(1, nil, tc.urls, []string{hashA})

			counts := make(map[string]int)
			for domain, hashes := range mapping.DomainToHashes {
				counts[domain] = len(hashes)
			}
			require.Equal(t, tc.want, counts, "a write with no live client still moves the counts of the torrents it names")
		})
	}
}

func TestRemoveTrackersSendsTheExactAddressesToQBittorrent(t *testing.T) {
	t.Parallel()
	const escaped = "https://bay.example.invalid/some%2Fthing?a=7&b=4"
	const pipe = "https://bay.example.invalid/a|b"
	const other = "udp://shore.example.invalid:9999/test"
	for name, tc := range map[string]struct {
		version string
		decode  bool
		urls    []string
		refuse  bool
	}{
		"ASCII URLs need no version lookup": {"", false, []string{other, other + "\x7f2"}, false},
		"four-part release":                 {"v4.4.3.1", false, []string{escaped}, false},
		"beta before URL decoding":          {"v5.0.0beta1", false, []string{escaped}, false},
		"RC with URL decoding":              {"v5.3.0rc1", true, []string{escaped}, false},
		"5.0.3 takes the URL as listed":     {"v5.0.3", false, []string{escaped}, false},
		"5.0.4 decodes once":                {"v5.0.4", true, []string{escaped}, false},
		"a pipe belongs to one URL":         {"v5.3.1", true, []string{other, pipe}, false},
		"a pipe on the old API":             {"v5.0.3", false, []string{pipe}, true},
		"unknown decoding rules":            {"v5.3.0unknown1", false, []string{escaped}, true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			received := make(chan []string, 2)
			rig := newWritePathRig(t, &stubFilesManager{}, func(stub http.Handler) http.Handler {
				return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					switch r.URL.Path {
					case "/api/v2/app/version":
						_, _ = w.Write([]byte(tc.version))
					case "/api/v2/torrents/removeTrackers":
						urls := strings.Split(r.FormValue("urls"), "|")
						if tc.decode {
							for i, raw := range urls {
								urls[i], _ = url.PathUnescape(raw)
							}
						}
						received <- urls
					default:
						stub.ServeHTTP(w, r)
					}
				})
			}, hashA)
			err := rig.sm.RemoveTorrentTrackers(t.Context(), 1, hashA, strings.Join(tc.urls, "\r\n"))
			if tc.refuse {
				require.Error(t, err)
				require.Empty(t, received)
				return
			}
			require.NoError(t, err)
			require.Len(t, received, 1)
			require.Equal(t, tc.urls, <-received)
		})
	}
}

func TestRefusedRemovalKeepsTheTrackerURLPrivate(t *testing.T) {
	t.Parallel()
	rig := newWritePathRig(t, &stubFilesManager{}, nil, hashA)
	err := rig.sm.RemoveTorrentTrackers(t.Context(), 1, hashA, "https://bay.example.invalid/private-marker")
	require.Error(t, err)
	require.NotContains(t, err.Error(), "private-marker")
}
