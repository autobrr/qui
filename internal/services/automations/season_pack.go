// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"
	"slices"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/rls"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/infohash"
	"github.com/autobrr/qui/pkg/releases"
)

type seasonStatuses map[infohash.Hash]string

func (statuses seasonStatuses) lookup(hash string) (string, bool) {
	h, err := infohash.Parse(hash)
	if err != nil {
		return "", false
	}
	status, known := statuses[h]
	return status, known
}

func (statuses seasonStatuses) unknown(hash string) bool {
	_, known := statuses.lookup(hash)
	return !known
}

type packCoverage struct {
	whole   bool
	unknown bool
	partial []releases.SeasonRead
}

type seasonPackSet map[string]packCoverage

func (packs seasonPackSet) status(r *rls.Release) (string, bool) {
	if r == nil {
		return "", false
	}
	if !r.HasSeason() || len(r.Seasons()) != 1 {
		return "", true
	}
	if !r.HasEpisode() {
		return SeasonPackStatusPack, true
	}
	coverage := packs[releases.SeasonPackKey(r)]
	if coverage.whole || slices.ContainsFunc(coverage.partial, func(pack releases.SeasonRead) bool { return pack.Covers(r) }) {
		return SeasonPackStatusPacked, true
	}
	if coverage.unknown {
		return "", false
	}
	return SeasonPackStatusUnpacked, true
}

func (packs seasonPackSet) statuses(local map[infohash.Hash]*rls.Release) seasonStatuses {
	statuses := make(seasonStatuses, len(local))
	for hash, r := range local {
		if status, known := packs.status(r); known {
			statuses[hash] = status
		}
	}
	return statuses
}

func (packs seasonPackSet) add(r *rls.Release, read releases.SeasonRead) {
	if read.Release != nil && (!read.Release.HasSeason() || read.Release.HasEpisode() || len(read.Release.Seasons()) != 1) {
		return
	}
	key := releases.SeasonPackKey(r)
	coverage := packs[key]
	switch {
	case read.Release == nil || read.Absolute:
		coverage.unknown = true
	case read.ConfirmedPack():
		coverage.partial = append(coverage.partial, read)
	default:
		coverage.whole = true
	}
	packs[key] = coverage
}

func (s *Service) readSeasonPacks(ctx context.Context, instanceID int, torrents []*qbt.Torrent, packs seasonPackSet, local map[infohash.Hash]*rls.Release) {
	var pending []*rls.Release
	var hashes []string
	for _, t := range torrents {
		r := s.releaseParser.Parse(t.Name)
		if releases.SeasonNeedsFiles(r) {
			pending = append(pending, r)
			hashes = append(hashes, t.Hash)
			continue
		}
		packs.add(r, releases.SeasonRead{Release: r})
		if local != nil {
			h, _ := infohash.Parse(t.Hash)
			local[h] = r
		}
	}
	if len(pending) == 0 {
		return
	}
	var stale []string
	files, err := s.filesReader.GetTorrentFilesBatch(ctx, instanceID, hashes, qbittorrent.FileListRead{
		Freshness: qbittorrent.FilesUntilChangedOrStale(),
		OnStale:   func(_ int, hash string) { stale = append(stale, hash) },
	})
	if err != nil {
		log.Debug().Err(err).Int("instanceID", instanceID).Msg("automations: some season pack file lists are unavailable")
	}
	for _, hash := range stale {
		delete(files, hash)
	}
	for i, r := range pending {
		read := s.releaseParser.ResolveSeason(r, qbittorrent.FileNames(files[hashes[i]]))
		packs.add(r, read)
		if local != nil {
			h, _ := infohash.Parse(hashes[i])
			local[h] = read.Release
		}
	}
}

func (s *Service) buildSeasonPackStatuses(ctx context.Context, instanceID int, torrents []*qbt.Torrent, needs RuleNeeds, claimed ...*qbt.Torrent) (same, anyInstance seasonStatuses) {
	packs := make(seasonPackSet)
	local := make(map[infohash.Hash]*rls.Release, len(torrents))
	s.readSeasonPacks(ctx, instanceID, torrents, packs, local)
	if needs.SeasonPack {
		same = packs.statuses(local)
	}
	if !needs.SeasonPackAnyInstance {
		return same, nil
	}
	instances, err := s.instanceStore.List(ctx)
	if err != nil {
		log.Warn().Err(err).Msg("automations: failed to list instances for season pack status")
		return same, nil
	}
	for _, inst := range instances {
		if !inst.IsActive {
			continue
		}
		if inst.ID == instanceID {
			s.readSeasonPacks(ctx, instanceID, claimed, packs, nil)
			continue
		}
		views, err := s.filesReader.GetCachedInstanceTorrents(ctx, inst.ID)
		if err != nil {
			log.Debug().Err(err).Int("instanceID", inst.ID).Msg("automations: failed to read cached torrents for season pack status, skipping instance")
			continue
		}
		others := make([]*qbt.Torrent, len(views))
		for i := range views {
			others[i] = views[i].Torrent
		}
		s.readSeasonPacks(ctx, inst.ID, others, packs, nil)
	}
	return same, packs.statuses(local)
}
