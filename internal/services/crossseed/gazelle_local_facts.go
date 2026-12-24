// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"slices"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
)

func (s *Service) gazelleLocalFacts(ctx context.Context, instanceID int, torrent *qbt.Torrent, hosts []string) ([]string, []byte) {
	var seeded []string
	instanceTorrents, err := s.syncManager.GetCachedInstanceTorrents(ctx, instanceID)
	if err != nil {
		log.Warn().
			Err(err).
			Int("instanceID", instanceID).
			Msg("[CROSSSEED-GAZELLE] failed to load cached instance torrents for prefilter")
	} else {
		matchedContent, _, _, err := s.findLayoutAwareContentPrefilterMatches(
			ctx,
			instanceID,
			torrent.Hash,
			torrent,
			s.releaseCache.Parse(torrent.Name),
			instanceTorrents,
		)
		if err != nil {
			log.Warn().Err(err).
				Int("instanceID", instanceID).
				Str("hash", torrent.Hash).
				Msg("[CROSSSEED-GAZELLE] failed to run content prefilter")
		}
		for _, host := range hosts {
			if slices.ContainsFunc(matchedContent, func(match contentPrefilterMatchedTorrent) bool {
				return s.trackerDomainsMatchIndexerDomain(match.trackerDomains, "", host)
			}) {
				log.Debug().
					Str("targetHost", host).
					Str("hash", torrent.Hash).
					Msg("[CROSSSEED-GAZELLE] Target tracker content already present locally, skipping search")
				seeded = append(seeded, host)
			}
		}
	}
	if len(seeded) == len(hosts) {
		return seeded, nil
	}

	exported, _, _, err := s.syncManager.ExportTorrent(ctx, instanceID, torrent.Hash)
	if err != nil || len(exported) == 0 {
		log.Warn().
			Err(err).
			Str("hash", torrent.Hash).
			Msg("[CROSSSEED-GAZELLE] Export torrent failed; falling back to filename matching only")
		return seeded, nil
	}
	for _, host := range hosts {
		site, ok := gazellemusic.SiteByHost(host)
		if !ok || slices.Contains(seeded, host) {
			continue
		}
		hashes, err := site.TargetHashes(exported)
		if err != nil {
			continue
		}
		if _, exists, hashErr := s.syncManager.HasTorrentByAnyHash(ctx, instanceID, hashes); hashErr == nil && exists {
			log.Debug().
				Str("targetHost", host).
				Str("hash", torrent.Hash).
				Strs("targetHashes", hashStrings(hashes)).
				Msg("[CROSSSEED-GAZELLE] Target hash already present locally, skipping search")
			seeded = append(seeded, host)
		}
	}
	return seeded, exported
}
