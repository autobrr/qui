// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/secrets"
)

type ActiveTrackers map[string]string

var (
	trackersShape = secrets.NewShape(secrets.TrackerPasskey, trackersWithoutPasskeys)

	webSeedShape = secrets.NewShape(secrets.TrackerPasskey, func(seed qbt.WebSeed) qbt.WebSeed {
		seed.URL = secrets.Origin(seed.URL)
		return seed
	})

	creationTaskShape = secrets.NewShape(secrets.TrackerPasskey, func(task qbt.TorrentCreationTask) qbt.TorrentCreationTask {
		task.Trackers = origins(task.Trackers)
		task.URLSeeds = origins(task.URLSeeds)
		return task
	}, "TaskID", "SourcePath", "TorrentFilePath", "Comment", "Source", "TimeAdded", "TimeStarted", "TimeFinished", "ErrorMessage")

	activeTrackersShape = secrets.NewShape(secrets.TrackerPasskey, func(trackers ActiveTrackers) ActiveTrackers {
		if trackers == nil {
			return nil
		}
		hidden := make(ActiveTrackers, len(trackers))
		for domain, announceURL := range trackers {
			hidden[domain] = secrets.Origin(announceURL)
		}
		return hidden
	})

	torrentResponseShape = secrets.NewSealedShape(secrets.TrackerPasskey, func(r TorrentResponse) (secrets.Audience, bool) {
		return secrets.Audience{}, r.rowsHidden
	})
)

func SecretShapes() []secrets.AnyShape {
	return []secrets.AnyShape{trackersShape, webSeedShape, creationTaskShape, activeTrackersShape, torrentResponseShape}
}

func origins(urls []string) []string {
	if urls == nil {
		return nil
	}
	hidden := make([]string, len(urls))
	for i, announceURL := range urls {
		hidden[i] = secrets.Origin(announceURL)
	}
	return hidden
}
