// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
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
