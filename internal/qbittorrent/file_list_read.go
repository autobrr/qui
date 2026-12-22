// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
)

func FileNames(files qbt.TorrentFiles) []string {
	names := make([]string, len(files))
	for i := range files {
		names[i] = files[i].Name
	}
	return names
}

type FileListRead struct {
	Freshness  FileListFreshness
	FetchLimit int
	AfterAdd   bool
	Failures   bool
	OnStale    func(instanceID int, hash string)
}

type FileListFreshness struct {
	mode   filesCacheMode
	maxAge time.Duration
	fresh  bool
}

func FilesByAge(maxAge time.Duration) FileListFreshness {
	return FileListFreshness{maxAge: maxAge}
}

func FilesUntilChanged() FileListFreshness {
	return FileListFreshness{mode: filesCacheUntilChanged}
}

func FilesUntilChangedOrStale() FileListFreshness {
	return FileListFreshness{mode: filesCacheUntilChangedOrStale}
}

func FilesFresh() FileListFreshness {
	return FileListFreshness{fresh: true}
}

func (r FileListRead) attempts() (int, time.Duration) {
	if r.AfterAdd {
		return bulkActionAddRetryAttempts, bulkActionSyncRetryInterval
	}
	return 1, 0
}
