// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"sync"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog"

	"github.com/autobrr/qui/internal/qbittorrent"
)

type singleAddSync interface {
	fileListReader
	GetTorrentRefs(ctx context.Context, instanceID int, filter qbittorrent.TorrentRefFilter) ([]*qbt.Torrent, error)
	GetTorrentProperties(ctx context.Context, instanceID int, hash string) (*qbt.TorrentProperties, error)
	RenameTorrent(ctx context.Context, instanceID int, hash, name string, actor qbittorrent.Actor) error
}

type singleAdd struct {
	*sourceReader
	placement          *placement
	syncManager        singleAddSync
	adder              *Adder
	aligner            *Aligner
	partialPool        *partialPoolCoordinator
	sizeMismatchWarned sync.Map
}

func (s *singleAdd) sizeMismatchLogLevel(sourceHash, matchedHash string) zerolog.Level {
	if _, seen := s.sizeMismatchWarned.LoadOrStore(sourceHash+"|"+matchedHash, struct{}{}); seen {
		return zerolog.TraceLevel
	}
	return zerolog.DebugLevel
}
