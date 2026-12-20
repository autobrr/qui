// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"iter"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/releases"
)

func (s *Service) seasonPackLookup(ctx context.Context, prep *seasonPackPrep, instances []*models.Instance) *heldLookup {
	lookup := s.heldTitles.lookup(ctx, heldTitlesQuery{
		announced:     namedRelease{release: prep.packRelease, rawName: prep.packName},
		titlesOnly:    true,
		everyInstance: true,
	}, instances)
	if lookup == nil {
		return nil
	}
	lookup.addTitles(prep.aliasTitles)
	return lookup
}

func seasonPackNotHeld(ctx context.Context, lookup *heldLookup) bool {
	if lookup == nil {
		return false
	}
	return lookup.holdsNothing(ctx, releases.ContentTypeTV) && (!lookup.awaitDueSyncs(ctx) || lookup.holdsNothing(ctx, releases.ContentTypeTV))
}

func (s *Service) seasonPackTorrents(ctx context.Context, prep *seasonPackPrep, lookup *heldLookup, matchedTitles map[string][]string) func(instanceID int) (iter.Seq2[*qbt.Torrent, []string], error) {
	answers := lookup != nil && lookup.answers(ctx)
	if prep.heldOnly && !answers {
		return noSeasonPackTorrents
	}
	if !answers {
		return func(instanceID int) (iter.Seq2[*qbt.Torrent, []string], error) {
			return s.seasonPackAllTorrents(ctx, instanceID, matchedTitles)
		}
	}
	found := lookup.candidates()
	return func(instanceID int) (iter.Seq2[*qbt.Torrent, []string], error) {
		candidates := found[instanceID]
		if prep.sonarrAnswers {
			candidates.alternateTitles = nil
		}
		return candidates.withAlternateTitles(), nil
	}
}

func (s *sourceReader) usableEpisodes(instanceID int, pack namedRelease, held []*qbt.Torrent, settings *models.CrossSeedAutomationSettings, aliasTitles []string) int {
	torrents := func(yield func(*qbt.Torrent, []string) bool) {
		for _, torrent := range held {
			if !yield(torrent, nil) {
				return
			}
		}
	}
	policy := seasonPackPolicy(settings)
	policy.UnsizedWebSourceRelabel = true
	matched, _ := s.matchEpisodesUnder(policy, instanceID, torrents, pack.rawName, pack.release, nil, settings, aliasTitles)
	return len(matched)
}

func (s *candidateLookup) heldUsableEpisodes(ctx context.Context, name string, eligible []*models.Instance) int {
	m := s.matcher()
	pack := namedRelease{release: m.parseSeasonPackName(name), rawName: name}
	if len(eligible) == 0 || !isTVSeasonPack(pack.release) {
		return 0
	}
	settings, err := s.savedAutomationSettings(ctx)
	if err != nil {
		log.Warn().Err(err).Str("torrentName", name).Msg("season pack: usable episodes not counted")
		return 0
	}
	packTitles := m.appendNormalizedReleaseTitles(nil, pack.release, pack.rawName)
	var titleBuf [16]string
	usable := 0
	for _, instance := range eligible {
		torrents, err := s.syncManager.GetTorrentRefs(ctx, instance.ID, qbittorrent.TorrentRefFilter{})
		if err != nil {
			log.Warn().Err(err).Int("instanceID", instance.ID).Str("torrentName", name).Msg("season pack: usable episodes not counted on instance")
			continue
		}
		var held []*qbt.Torrent
		for _, torrent := range torrents {
			if m.heldEpisodeOfSeason(m.readName(torrent.Name), pack.release.Series, packTitles, nil, titleBuf[:0]) {
				held = append(held, torrent)
			}
		}
		if len(held) > 0 {
			usable = max(usable, s.usableEpisodes(instance.ID, pack, held, settings, nil))
		}
	}
	return usable
}

func (m matcher) heldEpisodeOfSeason(side namedRelease, season int, packTitles, aliasTitles, titleBuf []string) bool {
	return isTVEpisode(side.release) && side.release.Series == season &&
		titleSetsMatch(m.appendNormalizedReleaseTitles(titleBuf, side.release, side.rawName), packTitles, nil, aliasTitles)
}

func (side namedRelease) seasoned() namedRelease {
	if side.seasonNumeral > 0 {
		withSeason := *side.release
		withSeason.Series = side.seasonNumeral
		side.release = &withSeason
	}
	return side
}

func noSeasonPackTorrents(int) (iter.Seq2[*qbt.Torrent, []string], error) {
	return func(func(*qbt.Torrent, []string) bool) {}, nil
}

func (c heldCandidates) withAlternateTitles() iter.Seq2[*qbt.Torrent, []string] {
	return func(yield func(*qbt.Torrent, []string) bool) {
		for _, torrent := range c.sorted() {
			if !yield(torrent, c.alternateTitles[torrent]) {
				return
			}
		}
	}
}
