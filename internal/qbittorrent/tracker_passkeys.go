// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"slices"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/secrets"
)

func TrackerOrigin(announceURL string) string {
	return secrets.Origin(announceURL)
}

func trackersWithoutPasskeys(trackers []qbt.TorrentTracker) []qbt.TorrentTracker {
	urls := make([]string, len(trackers))
	for i := range trackers {
		urls[i] = trackers[i].Url
	}
	hidden := slices.Clone(trackers)
	for i := range hidden {
		hidden[i].Url = TrackerOrigin(hidden[i].Url)
		hidden[i].Message = CleanTrackerMessage(hidden[i].Message, urls)
	}
	return hidden
}
