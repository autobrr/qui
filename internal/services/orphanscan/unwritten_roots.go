// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import qbt "github.com/autobrr/go-qbittorrent"

func isQueuedOrDownloadingState(state qbt.TorrentState) bool {
	switch state {
	case qbt.TorrentStateDownloading,
		qbt.TorrentStateForcedDl,
		qbt.TorrentStateStalledDl,
		qbt.TorrentStateQueuedDl:
		return true
	default:
		return false
	}
}

func isUnfinishedTorrentState(state qbt.TorrentState) bool {
	return isQueuedOrDownloadingState(state) ||
		state == qbt.TorrentStatePausedDl ||
		state == qbt.TorrentStateStoppedDl
}

func writtenRoots(torrent *qbt.Torrent, savePath, actualSavePath string) (string, string) {
	hasData := torrent.Completed > 0 || torrent.Downloaded > 0
	switch {
	case !hasData && isQueuedOrDownloadingState(torrent.State):
		return "", ""
	case actualSavePath == "":
		return savePath, ""
	case hasData && isUnfinishedTorrentState(torrent.State):
		return actualSavePath, ""
	default:
		return savePath, actualSavePath
	}
}

func rootsNoTorrentWroteTo(scanRoots []string, written map[string]struct{}) []string {
	var unwritten []string
	for _, root := range scanRoots {
		if _, ok := written[root]; !ok {
			unwritten = append(unwritten, root)
		}
	}
	return unwritten
}

func rootsNoMergedAliasWroteTo(unwritten []string, mergedInto map[string]string) []string {
	isUnwritten := make(map[string]bool, len(unwritten))
	for _, root := range unwritten {
		isUnwritten[root] = true
	}
	aliasWrote := make(map[string]bool)
	for alias, kept := range mergedInto {
		if !isUnwritten[alias] {
			aliasWrote[kept] = true
		}
	}
	var result []string
	for _, root := range unwritten {
		if !aliasWrote[root] {
			result = append(result, root)
		}
	}
	return result
}
