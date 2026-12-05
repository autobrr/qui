// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package jackett

import "github.com/autobrr/qui/internal/secrets"

var searchResultShape = secrets.NewShape(secrets.TrackerPasskey, func(r SearchResult) SearchResult {
	r.GUID = HiddenGUID(r.IndexerID, r.GUID, r.DownloadURL)
	r.DownloadURL = ""
	r.InfoURL = secrets.Origin(r.InfoURL)
	return r
}, "Indexer", "Title", "CategoryName", "InfoHashV1", "InfoHashV2", "IMDbID", "TVDbID", "TMDbID", "SearchIMDbID", "SearchTVDbID", "Source", "Collection", "Group")

func SecretShapes() []secrets.AnyShape {
	return []secrets.AnyShape{searchResultShape}
}
