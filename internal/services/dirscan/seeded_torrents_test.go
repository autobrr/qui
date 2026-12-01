// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package dirscan

import (
	"context"
	"sync/atomic"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/qbittorrent"
)

type seededTorrents struct {
	savePaths map[string]string
	files     map[string]qbt.TorrentFiles
	reads     atomic.Int32
}

func (s *seededTorrents) SeedingReady(context.Context, int) error { return nil }

func (s *seededTorrents) GetCachedInstanceTorrents(context.Context, int) ([]qbittorrent.CrossInstanceTorrentView, error) {
	s.reads.Add(1)
	views := make([]qbittorrent.CrossInstanceTorrentView, 0, len(s.savePaths))
	for hash, savePath := range s.savePaths {
		torrent := &qbt.Torrent{Hash: hash, Progress: 1, SavePath: savePath}
		views = append(views, qbittorrent.CrossInstanceTorrentView{TorrentView: &qbittorrent.TorrentView{Torrent: torrent}})
	}
	return views, nil
}

func (s *seededTorrents) GetTorrentFilesBatch(context.Context, int, []string, qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error) {
	return s.files, nil
}

func onlyTorrent(savePath string, names ...string) *seededTorrents {
	files := make(qbt.TorrentFiles, 0, len(names))
	for _, name := range names {
		files = append(files, qbt.TorrentFile{Name: name, Priority: 1})
	}
	return &seededTorrents{
		savePaths: map[string]string{indexHashA: savePath},
		files:     map[string]qbt.TorrentFiles{indexHashA: files},
	}
}
