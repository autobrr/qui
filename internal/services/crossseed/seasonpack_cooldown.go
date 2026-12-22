// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"strconv"
	"time"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/packoutcome"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/pkg/infohash"
	"github.com/autobrr/qui/pkg/releases"
)

const seasonPackCooldownWait = 12 * time.Hour

type seasonPackCooldowns struct {
	candidates *candidateLookup
	placement  *placement
	store      *models.CrossSeedStore
	blocklist  *models.CrossSeedBlocklistStore
}

type seasonPackIdentity struct {
	name     string
	release  string
	hash     infohash.Hash
	eligible []*models.Instance
	waits    bool
}

type seasonPackHold struct {
	scope   models.SeasonPackCooldownScope
	forGood bool
	until   time.Time
	addTo   []*models.Instance
}

func (s *sourceReader) seasonPackIdentity(name string, hash infohash.Hash, eligible []*models.Instance) seasonPackIdentity {
	return seasonPackIdentity{
		name:     name,
		release:  releases.SeasonPackKey(s.matcher().parseSeasonPackName(name)),
		hash:     hash,
		eligible: eligible,
	}
}

func seasonPackWaitMessage(name string) string {
	return "Season pack diversion recently failed for " + name + "; waiting out cooldown"
}

func (s *Service) listingSeasonPack(ctx context.Context, title, infoHashV1, infoHashV2 string, instanceIDs []int) seasonPackIdentity {
	var hash infohash.Hash
	if hashes := torrentSearchResultInfoHashes(infoHashV1, infoHashV2); len(hashes) > 0 {
		hash = hashes[0]
	}
	return s.seasonPackIdentity(title, hash, s.linkEligibleInstances(ctx, instanceIDs))
}

func (s *sourceReader) linkEligibleInstances(ctx context.Context, instanceIDs []int) []*models.Instance {
	instances, err := s.resolveInstances(ctx, instanceIDs)
	if err != nil {
		log.Warn().Err(err).Ints("instanceIDs", instanceIDs).Msg("season pack: instances for the cooldown not resolved")
	}
	return filterLinkEligible(instances)
}

func (s *seasonPackCooldowns) wait(ctx context.Context, pack seasonPackIdentity) (seasonPackHold, bool) {
	now := time.Now().UTC()
	hold, waits := seasonPackHold{}, false
	if cooldown, found := s.get(ctx, models.SeasonPackCooldownTorrent, pack.hash.String()); found &&
		(cooldown.HeldForGood || now.Before(cooldown.FailedAt.Add(seasonPackCooldownWait))) {
		hold, waits = seasonPackHold{scope: cooldown.Scope, forGood: cooldown.HeldForGood, until: cooldown.FailedAt.Add(seasonPackCooldownWait)}, true
	} else if skipRecheck := s.skipRecheckHolds(ctx, pack, now); skipRecheck.held && len(skipRecheck.free) == 0 {
		hold, waits = seasonPackHold{scope: models.SeasonPackCooldownSkipRecheck, until: skipRecheck.until}, true
	} else if cooldown, found := s.get(ctx, models.SeasonPackCooldownRelease, pack.release); found &&
		now.Before(cooldown.FailedAt.Add(seasonPackCooldownWait)) && !skipRecheck.returned &&
		s.candidates.heldUsableEpisodes(ctx, pack.name, skipRecheck.free) <= cooldown.UsableEpisodes {
		hold, waits = seasonPackHold{scope: cooldown.Scope, until: cooldown.FailedAt.Add(seasonPackCooldownWait)}, true
	} else if skipRecheck.held {
		hold.addTo = skipRecheck.free
	}
	if waits {
		event := log.Trace().Str("torrentName", pack.name).Str("scope", string(hold.scope))
		if hold.forGood {
			event.Bool("forGood", true).Msg("season pack: held for good after a failed add")
		} else {
			event.Time("until", hold.until).Msg("season pack: waiting out its cooldown")
		}
	}
	return hold, waits
}

type skipRecheckState struct {
	free     []*models.Instance
	until    time.Time
	held     bool
	returned bool
}

func (s *seasonPackCooldowns) skipRecheckHolds(ctx context.Context, pack seasonPackIdentity, now time.Time) skipRecheckState {
	var state skipRecheckState
	for _, instance := range pack.eligible {
		cooldown, found := s.get(ctx, models.SeasonPackCooldownSkipRecheck, skipRecheckHoldKey(instance.ID, pack.release))
		ends := cooldown.FailedAt.Add(seasonPackCooldownWait)
		if found && now.Before(ends) && s.skipRecheckOn(ctx) &&
			s.candidates.heldUsableEpisodes(ctx, pack.name, []*models.Instance{instance}) <= cooldown.UsableEpisodes {
			state.held, state.until = true, ends
			continue
		}
		state.free = append(state.free, instance)
		state.returned = state.returned || found
	}
	return state
}

func (s *seasonPackCooldowns) skipRecheckOn(ctx context.Context) bool {
	settings, err := s.candidates.GetAutomationSettings(ctx)
	if err != nil {
		log.Warn().Err(err).Msg("season pack: Skip recheck setting for the cooldown not read")
		return false
	}
	return settings.SkipRecheck
}

func skipRecheckHoldKey(instanceID int, release string) string {
	return strconv.Itoa(instanceID) + ":" + release
}

func (s *seasonPackCooldowns) get(ctx context.Context, scope models.SeasonPackCooldownScope, key string) (models.SeasonPackCooldown, bool) {
	if s.store == nil || key == "" {
		return models.SeasonPackCooldown{}, false
	}
	cooldown, found, err := s.store.GetSeasonPackCooldown(ctx, scope, key)
	if err != nil {
		log.Warn().Err(err).Str("scope", string(scope)).Msg("season pack: cooldown not read")
	}
	return cooldown, found
}

func (s *seasonPackCooldowns) record(ctx context.Context, pack seasonPackIdentity, result *seasonPackApplyResult) {
	cooldown, starts := seasonPackCooldownOf(pack, result)
	if !starts || s.store == nil {
		return
	}
	switch cooldown.Scope {
	case models.SeasonPackCooldownRelease:
		cooldown.UsableEpisodes = s.candidates.heldUsableEpisodes(ctx, pack.name, pack.eligible)
		if pack.waits {
			s.endSkipRecheckHolds(ctx, pack)
		}
	case models.SeasonPackCooldownSkipRecheck:
		s.end(ctx, pack, models.SeasonPackCooldownRelease, pack.release)
		if refused := findInstance(pack.eligible, result.instanceID); refused != nil {
			cooldown.UsableEpisodes = s.candidates.heldUsableEpisodes(ctx, pack.name, []*models.Instance{refused})
		}
	case models.SeasonPackCooldownTorrent:
	}
	cooldown.FailedAt = time.Now().UTC()
	if err := s.store.RecordSeasonPackCooldown(ctx, cooldown, cooldown.FailedAt.Add(-seasonPackCooldownWait)); err != nil {
		log.Warn().Err(err).Str("torrentName", pack.name).Str("reason", result.outcome.Code()).Msg("season pack: cooldown not recorded")
	}
}

func (s *seasonPackCooldowns) endSkipRecheckHolds(ctx context.Context, pack seasonPackIdentity) {
	keys := make([]string, 0, len(pack.eligible))
	for _, instance := range pack.eligible {
		keys = append(keys, skipRecheckHoldKey(instance.ID, pack.release))
	}
	s.end(ctx, pack, models.SeasonPackCooldownSkipRecheck, keys...)
}

func (s *seasonPackCooldowns) end(ctx context.Context, pack seasonPackIdentity, scope models.SeasonPackCooldownScope, keys ...string) {
	if err := s.store.DeleteSeasonPackCooldowns(ctx, scope, keys); err != nil {
		log.Warn().Err(err).Str("torrentName", pack.name).Str("scope", string(scope)).Msg("season pack: cooldowns not ended")
	}
}

func (s *Service) recordSubmittedSeasonPackOutcome(ctx context.Context, req seasonPackRequest, result *seasonPackApplyResult) {
	if result.outcome.Applied() {
		return
	}
	var hash infohash.Hash
	if torrentBytes, err := decodeTorrentData(req.torrentData); err == nil {
		if meta, err := ParseTorrentMetadataWithInfo(torrentBytes); err == nil {
			if seasonPackHeldForGood(result) && s.ownNameReadsEpisodes(meta) {
				return
			}
			hash = primaryTorrentHash(meta)
		}
	}
	s.cooldowns.record(ctx, s.seasonPackIdentity(req.name, hash, s.linkEligibleInstances(ctx, req.instanceIDs)), result)
}

func (s *Service) recordPreparedSeasonPackOutcome(ctx context.Context, prep *seasonPackPrep, result *seasonPackApplyResult) {
	if result.outcome.Applied() || seasonPackHeldForGood(result) && s.ownNameReadsEpisodes(prep.meta) {
		return
	}
	s.cooldowns.record(ctx, s.seasonPackIdentity(prep.packName, primaryTorrentHash(prep.meta), prep.eligible), result)
}

func (s *Service) ownNameReadsEpisodes(meta TorrentMetadata) bool {
	m := s.matcher()
	return len(m.extractPackEpisodes(meta.Files, m.parseSeasonPackName(meta.Name))) > 0
}

func seasonPackCooldownOf(pack seasonPackIdentity, result *seasonPackApplyResult) (models.SeasonPackCooldown, bool) {
	if result == nil {
		return models.SeasonPackCooldown{}, false
	}
	switch cooldown := result.outcome.Cooldown(); {
	case cooldown == packoutcome.ReleaseCooldown:
		return models.SeasonPackCooldown{Scope: models.SeasonPackCooldownRelease, Key: pack.release}, true
	case cooldown == packoutcome.SkipRecheckHold:
		return models.SeasonPackCooldown{Scope: models.SeasonPackCooldownSkipRecheck, Key: skipRecheckHoldKey(result.instanceID, pack.release)}, true
	case cooldown == packoutcome.NoCooldown, pack.hash.IsZero():
		return models.SeasonPackCooldown{}, false
	default:
		return models.SeasonPackCooldown{Scope: models.SeasonPackCooldownTorrent, Key: pack.hash.String(), HeldForGood: cooldown == packoutcome.TorrentHeldForGood}, true
	}
}

func seasonPackHeldForGood(result *seasonPackApplyResult) bool {
	return result != nil && result.outcome.Cooldown() == packoutcome.TorrentHeldForGood
}

func (s *seasonPackCooldowns) skip(ctx context.Context, pack seasonPackIdentity, response *CrossSeedResponse) (addTo []*models.Instance, skipped bool) {
	if s.blockedEverywhere(ctx, pack.eligible, pack.hash) {
		log.Trace().Str("torrentName", pack.name).Msg("season pack: skipped, on the cross-seed blocklist of every instance")
		response.seasonPackSkip = "Season pack " + pack.name + " is on the cross-seed blocklist of every instance"
		response.seasonPackSkipReason = runresult.Blocked
		return nil, true
	}
	hold, waits := s.wait(ctx, pack)
	if waits {
		response.seasonPackSkip = seasonPackWaitMessage(pack.name)
		response.seasonPackSkipReason = runresult.SeasonPackCooldown
	}
	response.seasonPackHeldForGood = hold.forGood
	return hold.addTo, waits
}

func (s *seasonPackCooldowns) blockedEverywhere(ctx context.Context, eligible []*models.Instance, hash infohash.Hash) bool {
	if s.blocklist == nil || hash.IsZero() || len(eligible) == 0 {
		return false
	}
	for _, instance := range eligible {
		route, _, err := s.placement.savedRouteOf(ctx, instance.ID)
		if err != nil {
			return false
		}
		if _, blocked, err := s.blocklist.FindBlocked(ctx, route.receiverOf(instance.ID), []infohash.Hash{hash}); err != nil || !blocked {
			return false
		}
	}
	return true
}
