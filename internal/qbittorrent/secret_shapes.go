// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"slices"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/secrets"
)

type ActiveTrackers map[string]string

type ActiveTrackerURLs map[string][]string

var (
	torrentPlain = []string{"Category", "Comment", "CreatedBy", "ContentPath", "DownloadPath", "Hash", "InfohashV1", "InfohashV2", "Name", "SavePath", "ShareLimitAction", "ShareLimitsMode", "Tags"}
	rowPlain     = slices.Concat(torrentPlain, []string{"QuiHelper", "CopyGroup.ID", "CopyGroup.FirstSorted.Hash"})

	torrentShape = secrets.NewShape(secrets.TrackerPasskey, func(t qbt.Torrent) qbt.Torrent {
		t.Tracker = secrets.Origin(t.Tracker)
		t.Trackers = trackersShape.Hidden(secrets.Audience{}, t.Trackers)
		t.MagnetURI = ""
		return t
	}, torrentPlain...)

	torrentViewShape = secrets.NewShape(secrets.TrackerPasskey, func(row TorrentView) TorrentView {
		row.Torrent = new(torrentShape.Hidden(secrets.Audience{}, *row.Torrent))
		return row
	}, rowPlain...)

	crossInstanceTorrentViewShape = secrets.NewShape(secrets.TrackerPasskey, func(row CrossInstanceTorrentView) CrossInstanceTorrentView {
		row.TorrentView = new(torrentViewShape.Hidden(secrets.Audience{}, *row.TorrentView))
		return row
	}, slices.Concat(rowPlain, []string{"InstanceName"})...)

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

	creatorTaskShape = secrets.NewShape(secrets.TrackerPasskey, func(task CreatorTask) CreatorTask {
		task.TorrentCreationTask = creationTaskShape.Hidden(secrets.Audience{}, task.TorrentCreationTask)
		return task
	}, "TaskID", "SourcePath", "TorrentFilePath", "Comment", "Source", "TimeAdded", "TimeStarted", "TimeFinished",
		"ErrorMessage", "ErrorCode", "Engine", "Phase", "Warnings.Code", "Warnings.Options", "Artifacts.TrackerHosts", "Artifacts.FilePath")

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

	activeTrackerURLsShape = secrets.NewShape(secrets.TrackerPasskey, func(trackers ActiveTrackerURLs) ActiveTrackerURLs {
		if trackers == nil {
			return nil
		}
		hidden := make(ActiveTrackerURLs, len(trackers))
		for domain, urls := range trackers {
			redacted := make([]string, 0, len(urls))
			for _, announceURL := range urls {
				if origin := secrets.Origin(announceURL); origin != "" {
					redacted = append(redacted, origin)
				}
			}
			slices.Sort(redacted)
			hidden[domain] = slices.Compact(redacted)
		}
		return hidden
	})

	torrentMagnetResponseShape = secrets.NewShape(secrets.TrackerPasskey, func(r TorrentMagnetResponse) TorrentMagnetResponse {
		hidden := make([]string, len(r.Values))
		for i, magnet := range r.Values {
			hidden[i] = secrets.Magnet(magnet)
		}
		r.Values = hidden
		return r
	})

	rssItemsShape = secrets.NewRawShape(secrets.TrackerPasskey, hiddenRSSItems)

	rssRuleShape = secrets.NewShape(secrets.TrackerPasskey, hiddenRSSRule,
		"MustContain", "MustNotContain", "EpisodeFilter", "LastMatch", "PreviouslyMatchedEpisodes", "SavePath", "AssignedCategory", "TorrentContentLayout",
		"TorrentParams.Category", "TorrentParams.Tags", "TorrentParams.SavePath", "TorrentParams.DownloadPath", "TorrentParams.ContentLayout",
		"TorrentParams.OperatingMode", "TorrentParams.ShareLimitAction", "TorrentParams.ShareLimitsMode", "TorrentParams.StopCondition")

	rssMatchingArticlesShape = secrets.NewShape(secrets.TrackerPasskey, hiddenRSSMatchingArticles)

	torrentResponseShape = secrets.NewSealedShape(secrets.TrackerPasskey, func(r TorrentResponse) (secrets.Audience, bool) {
		return r.rowsHiddenFor, r.rowsHidden
	})
)

func SecretShapes() []secrets.AnyShape {
	return []secrets.AnyShape{trackersShape, webSeedShape, creationTaskShape, creatorTaskShape, activeTrackersShape, activeTrackerURLsShape, torrentShape, torrentViewShape, crossInstanceTorrentViewShape, torrentResponseShape, torrentMagnetResponseShape, rssItemsShape, rssRuleShape, rssMatchingArticlesShape}
}

func (r *TorrentResponse) hideRowsFor(a secrets.Audience) {
	r.Torrents = torrentViewShape.HiddenAll(a, r.Torrents)
	r.CrossInstanceTorrents = crossInstanceTorrentViewShape.HiddenAll(a, r.CrossInstanceTorrents)
	r.rowsHidden, r.rowsHiddenFor = true, a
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
