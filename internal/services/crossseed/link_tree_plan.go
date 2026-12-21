// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/linktree"
	"github.com/autobrr/qui/pkg/hardlinktree"
)

func linkSources(d fsops.PathDialect, pairs []catalogFilePair, toLink []hardlinktree.TorrentFile, existing []hardlinktree.ExistingFile) ([]linktree.Link, error) {
	if len(pairs) > 0 {
		return catalogLinks(d, pairs, existing)
	}
	matched, err := hardlinktree.MatchFiles(toLink, existing)
	if err != nil {
		return nil, err
	}
	links := make([]linktree.Link, 0, len(matched))
	for _, m := range matched {
		links = append(links, linktree.Link{TorrentPath: m.RelPath, SourcePath: m.AbsPath})
	}
	return links, nil
}

type singleAddTorrent struct {
	hash, name                 string
	files                      qbt.TorrentFiles
	trackerDomain, indexerName string
}

func (s *placement) planSingleAddTree(
	ctx context.Context,
	backend fsops.Backend,
	instance *models.Instance,
	candidate CrossSeedCandidate,
	torrent singleAddTorrent,
	toLink []hardlinktree.TorrentFile,
	matchedFiles qbt.TorrentFiles,
	savePath string,
) (*linktree.TreePlan, error) {
	d := backend.Paths()
	existing := make([]hardlinktree.ExistingFile, 0, len(matchedFiles))
	for _, f := range matchedFiles {
		existing = append(existing, hardlinktree.ExistingFile{
			AbsPath: d.Join(savePath, d.FromSlash(f.Name)),
			RelPath: f.Name,
			Size:    f.Size,
		})
	}
	links, err := linkSources(d, candidate.filePairs, toLink, existing)
	if err != nil {
		return nil, &linktree.Error{Kind: linktree.InvalidPlan, Err: err}
	}

	torrentFiles := make([]string, 0, len(torrent.files))
	for _, f := range torrent.files {
		torrentFiles = append(torrentFiles, f.Name)
	}
	cfg, _ := linktree.ConfigOf(instance)
	var trackerFolder string
	if cfg.Preset == linktree.PresetByTracker {
		trackerFolder = linktree.TrackerFolderName(ctx, s.trackerCustomizationStore, torrent.trackerDomain, torrent.indexerName)
	}
	_, receiverName := candidate.receiver()
	return linktree.Plan(ctx, linktree.Request{
		Backend:        backend,
		Config:         cfg,
		TrackerFolder:  trackerFolder,
		InstanceFolder: receiverName,
		Torrent:        linktree.Torrent{InfoHash: torrent.hash, Name: torrent.name, Files: torrentFiles},
		Links:          links,
	})
}
