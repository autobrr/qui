// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package backups

import "github.com/autobrr/qui/internal/secrets"

var liveTorrentShape = secrets.NewShape(secrets.TrackerPasskey, func(t LiveTorrent) LiveTorrent {
	if t.TrackerURLs != nil {
		hidden := make([]string, len(t.TrackerURLs))
		for i, announceURL := range t.TrackerURLs {
			hidden[i] = secrets.Origin(announceURL)
		}
		t.TrackerURLs = hidden
	}
	return t
}, "Hash", "Name", "Category", "Tags", "InfoHashV1", "InfoHashV2", "SavePath")

func SecretShapes() []secrets.AnyShape {
	return []secrets.AnyShape{liveTorrentShape}
}
