// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"github.com/autobrr/qui/internal/secrets"
	"github.com/autobrr/qui/internal/services/jackett"
)

var localMatchShape = secrets.NewShape(secrets.TrackerPasskey, func(m LocalMatch) LocalMatch {
	m.Tracker = secrets.Origin(m.Tracker)
	return m
}, "InstanceName", "Hash", "Name", "SavePath", "ContentPath", "Category", "Tags", "State", "TrackerHealth", "MatchType")

var torrentSearchResultShape = secrets.NewShape(secrets.TrackerPasskey, func(r TorrentSearchResult) TorrentSearchResult {
	r.GUID = jackett.HiddenGUID(r.IndexerID, r.GUID, r.DownloadURL)
	r.DownloadURL = ""
	r.InfoURL = secrets.Origin(r.InfoURL)
	return r
}, "Indexer", "Title", "CategoryName", "PublishDate", "InfoHashV1", "InfoHashV2", "IMDbID", "TVDbID", "MatchReason")

func SecretShapes() []secrets.AnyShape {
	return []secrets.AnyShape{localMatchShape, torrentSearchResultShape}
}
