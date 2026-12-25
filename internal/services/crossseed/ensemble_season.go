// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/rls"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/pkg/releases"
)

const (
	ensembleSeasonHashPrefix = "season:"

	ensembleMinEpisodes = 3

	ensembleMaxApplyAttempts = 3
)

type ensembleGroupKey struct {
	normalizedTitle string
	season          int
}

func isEnsembleSeasonCandidate(hash string) bool {
	return strings.HasPrefix(hash, ensembleSeasonHashPrefix)
}

var seasonRangeRe = regexp.MustCompile(`(?i)\bS(?:eason[ ._-]?)?(\d{1,2})[ ._-]?-[ ._-]?S?(\d{1,2})\b`)

func isSeasonRangePack(name string) bool {
	m := seasonRangeRe.FindStringSubmatch(name)
	if m == nil {
		return false
	}
	start, _ := strconv.Atoi(m[1])
	end, _ := strconv.Atoi(m[2])
	return end > start
}

func ensembleSeasonPseudoHash(key ensembleGroupKey) string {
	return fmt.Sprintf("%s%s:s%02d", ensembleSeasonHashPrefix, key.normalizedTitle, key.season)
}

func parseEnsembleSeasonPseudoHash(hash string) (ensembleGroupKey, bool) {
	rest, ok := strings.CutPrefix(hash, ensembleSeasonHashPrefix)
	if !ok {
		return ensembleGroupKey{}, false
	}
	idx := strings.LastIndex(rest, ":s")
	if idx <= 0 {
		return ensembleGroupKey{}, false
	}
	season, err := strconv.Atoi(rest[idx+2:])
	if err != nil || season < 0 {
		return ensembleGroupKey{}, false
	}
	return ensembleGroupKey{normalizedTitle: rest[:idx], season: season}, true
}

type ensembleGroup struct {
	displayTitle string
	episodes     map[int]struct{}
	addedOn      int64
}

func (s *Service) buildEnsembleSeasonCandidates(ctx context.Context, instanceID int, torrents, packSource []*qbt.Torrent, copyAddedOn map[string]int64) []*qbt.Torrent {
	groups := s.ensembleEpisodeGroups(instanceID, torrents, copyAddedOn)
	packs := s.seededSeasonPacks(ctx, instanceID, packSource, groups)

	virtual := make([]*qbt.Torrent, 0, len(groups))
	for key, group := range groups {
		if len(group.episodes) < ensembleMinEpisodes {
			continue
		}
		if _, packSeeded := packs[key]; packSeeded {
			continue
		}
		name := group.displayTitle
		if key.season > 0 {
			name = fmt.Sprintf("%s S%02d", group.displayTitle, key.season)
		}
		virtual = append(virtual, &qbt.Torrent{
			Hash:     ensembleSeasonPseudoHash(key),
			Name:     name,
			Progress: 1.0,
			AddedOn:  group.addedOn,
		})
	}

	slices.SortFunc(virtual, func(a, b *qbt.Torrent) int {
		return strings.Compare(a.Hash, b.Hash)
	})
	return virtual
}

func (s *Service) seededSeasonPacks(ctx context.Context, instanceID int, packSource []*qbt.Torrent, groups map[ensembleGroupKey]*ensembleGroup) map[ensembleGroupKey]struct{} {
	var ambiguous []*qbt.Torrent
	packs := make(map[ensembleGroupKey]struct{})
	for _, pack := range packSource {
		release := s.releaseCache.Parse(pack.Name)
		if !isTVSeasonPack(release) {
			continue
		}
		if releases.IsEpisodeRange(release) {
			continue
		}
		key := ensembleGroupKey{
			normalizedTitle: s.stringNormalizer.Normalize(release.Title),
			season:          release.Series,
		}
		if group := groups[key]; group == nil || len(group.episodes) < ensembleMinEpisodes {
			continue
		}
		if releases.SeasonNeedsFiles(release) {
			ambiguous = append(ambiguous, pack)
			continue
		}
		packs[key] = struct{}{}
	}
	if len(ambiguous) == 0 {
		return packs
	}
	reads := s.readLocalTorrents(ctx, instanceID, slices.Values(ambiguous))
	for _, pack := range ambiguous {
		read := reads.read(s.matcher(), instanceID, pack)
		if read.season == nil || !read.season.ConfirmedPack() {
			continue
		}
		key := ensembleGroupKey{normalizedTitle: s.stringNormalizer.Normalize(read.release.Title), season: read.release.Series}
		if group := groups[key]; group != nil && group.coveredBy(read.season) {
			packs[key] = struct{}{}
		}
	}
	return packs
}

func (g *ensembleGroup) coveredBy(episodes *releases.SeasonRead) bool {
	for ep := range g.episodes {
		if !episodes.Contains(ep) {
			return false
		}
	}
	return true
}

func (s *Service) ensembleEpisodeGroups(instanceID int, torrents []*qbt.Torrent, copyAddedOn map[string]int64) map[ensembleGroupKey]*ensembleGroup {
	groups := make(map[ensembleGroupKey]*ensembleGroup)
	for _, torrent := range torrents {
		if s.sourceGate().check(instanceID, torrent, sourceFilter{}) != sourcePass {
			continue
		}
		release := s.releaseCache.Parse(torrent.Name)
		isRange := releases.IsEpisodeRange(release)
		if !isTVEpisode(release) && !isRange {
			continue
		}
		key := ensembleGroupKey{
			normalizedTitle: s.stringNormalizer.Normalize(release.Title),
			season:          release.Series,
		}
		if key.normalizedTitle == "" {
			continue
		}
		group := groups[key]
		if group == nil {
			group = &ensembleGroup{episodes: make(map[int]struct{})}
			groups[key] = group
		}
		if group.displayTitle == "" {
			group.displayTitle = release.Title
		}
		group.addedOn = max(group.addedOn, torrent.AddedOn, copyAddedOn[torrent.Hash])
		group.addEpisodes(release, isRange)
	}
	return groups
}

func (g *ensembleGroup) addEpisodes(release *rls.Release, isRange bool) {
	if !isRange {
		g.episodes[release.Episode] = struct{}{}
		return
	}
	for _, se := range release.SeriesEpisodes() {
		if se[0] == release.Series {
			g.episodes[se[1]] = struct{}{}
		}
	}
}

func (s *Service) processEnsembleSeasonCandidate(ctx context.Context, state *searchRunState, candidate searchCandidate, processedAt time.Time) (bool, error) {
	torrent := candidate.torrent
	key, ok := parseEnsembleSeasonPseudoHash(torrent.Hash)
	if !ok {
		log.Debug().Str("hash", torrent.Hash).Msg("[CROSSSEED-ENSEMBLE] Unparseable ensemble candidate")
		return false, nil
	}

	if state.gazelleOnly() {
		s.recordEnsembleOutcome(ctx, state, candidate, processedAt, runresult.NoSite, "season pack searches require a Torznab indexer")
		return false, nil
	}
	if s.deferCandidate(ctx, state, candidate, false) {
		return false, nil
	}

	source := s.matcher().readName(torrent.Name)
	gatherIn := s.matcher().buildTorznabRequest(torznabRequestInput{
		torrentName: torrent.Name,
		source:      source,
		contentInfo: DetermineContentType(source.release),
		indexerIDs:  state.resolvedTorznabIndexerIDs,
	})
	gatherIn.AltTitle = ""
	gatherIn.AltTitleSeason = nil
	gatherIn.LogPrefix = "[CROSSSEED-ENSEMBLE]"
	searchReq := gatherIn.Req
	if len(searchReq.Categories) > 0 {
		searchReq.Categories = s.jackettService.GetOptimalCategoriesForIndexers(ctx, searchReq.Categories, searchReq.IndexerIDs)
	}

	searchCtx := jackett.WithSearchPriority(ctx, jackett.RateLimitPriorityBackground)

	usable := func(res jackett.SearchResult) bool { return s.ensemblePackAdmissible(res.Title, key) }
	resp, _, answered, err := s.newSearchGatherer(usable).Gather(ctx, searchCtx, gatherIn)
	candidate.source.searched = true
	if err != nil {
		if ctx.Err() != nil {
			return false, ctx.Err()
		}
		if errors.Is(err, errSearchTimedOut) {
			s.recordEnsembleOutcome(ctx, state, candidate, processedAt, runresult.SearchTimedOut, err.Error())
			return true, nil
		}
		s.recordEnsembleOutcome(ctx, state, candidate, processedAt, runresult.SearchFailed, err.Error())
		return true, err
	}
	if answered {
		state.torznabSearched = true
	}

	if s.automationStore != nil {
		if histErr := s.automationStore.UpsertSearchHistory(ctx, candidate.source.instanceID, torrent.Hash, processedAt); histErr != nil {
			log.Debug().Err(histErr).Msg("failed to update ensemble search history")
		}
	}

	s.applyEnsembleSearchResults(ctx, state, candidate, key, searchReq.Query, resp, processedAt)
	return true, nil
}

func (s *Service) applyEnsembleSearchResults(ctx context.Context, state *searchRunState, candidate searchCandidate, key ensembleGroupKey, query string, resp *jackett.SearchResponse, processedAt time.Time) {
	source, torrent := candidate.source, candidate.torrent
	defaults := state.applyDefaults()
	admitted := 0
	successCount := 0
	failedAttempt := false
	indexerAdds := make(map[int]int)
	indexerFails := make(map[int]int)
	attemptedNames := make(map[string]struct{})
	skips := make(map[string]struct{})

	for _, res := range resp.Results {
		if !s.ensemblePackAdmissible(res.Title, key) {
			continue
		}
		normName := canonicalReleaseNameKey(res.Title)
		if reason := s.ensembleListingSkip(ctx, source.instanceID, res, attemptedNames, normName); reason != "" {
			skips[reason] = struct{}{}
			continue
		}

		admitted++
		if admitted > ensembleMaxApplyAttempts {
			break
		}

		match := torrentSearchResultFromJackett(res, "season pack from seeded episodes", 0, searchDecisionProvenance{Class: searchCandidateClassStrict})
		attemptResult, attemptErr := s.executeCrossSeedSearchAttempt(ctx, source.instanceID, defaults, torrent, match, processedAt)
		if attemptResult.seasonPackHold != "" {
			skips[attemptResult.seasonPackHold] = struct{}{}
			delete(attemptedNames, normName)
			admitted--
			continue
		}
		switch attemptResult.Status {
		case models.CrossSeedSearchResultStatusAdded:
			s.searchMu.Lock()
			state.run.CrossSeedsAdded++
			source.status.CrossSeedsAdded++
			s.searchMu.Unlock()
			successCount++
			indexerAdds[match.IndexerID]++
		case models.CrossSeedSearchResultStatusFailed:
			failedAttempt = true
			indexerFails[match.IndexerID]++
		case models.CrossSeedSearchResultStatusSkipped:
		}
		s.appendSearchAttempt(ctx, state, source, attemptResult.CrossSeedSearchResult, attemptResult.recheck)
		if attemptErr != nil {
			failedAttempt = true
			indexerFails[match.IndexerID]++
		}
		if successCount > 0 {
			break
		}
	}

	s.reportIndexerOutcomes(resp.JobID, indexerAdds, indexerFails)

	log.Debug().
		Str("group", torrent.Hash).
		Str("query", query).
		Int("results", len(resp.Results)).
		Int("admitted", admitted).
		Int("added", successCount).
		Msg("[CROSSSEED-ENSEMBLE] Season pack search completed")

	if admitted == 0 {
		s.recordEnsembleOutcome(ctx, state, candidate, processedAt, runresult.NoMatch, ensembleMissDetail(resp, skips))
		return
	}
	s.noteApply(source, defaults.linkedReads, failedAttempt)
	s.finishSearchCandidate(ctx, state, source, successCount, failedAttempt)
}

func ensembleMissDetail(resp *jackett.SearchResponse, skips map[string]struct{}) string {
	if len(resp.Results) == 0 {
		return (&SearchDecisionTrace{}).noMatchDetail(resp.Partial)
	}
	if len(skips) == 0 {
		return "no pack for this series and season"
	}
	return strings.Join(slices.Sorted(maps.Keys(skips)), " · ")
}

var releaseNameKeyRe = regexp.MustCompile(`[^\p{L}\p{N}]+`)

func canonicalReleaseNameKey(name string) string {
	return releaseNameKeyRe.ReplaceAllString(strings.ToLower(name), "")
}

func (s *Service) ensembleListingSkip(ctx context.Context, instanceID int, res jackett.SearchResult, attemptedNames map[string]struct{}, normName string) string {
	if _, dup := attemptedNames[normName]; dup {
		return "duplicate listing"
	}
	if hashes := torrentSearchResultInfoHashes(res.InfoHashV1, res.InfoHashV2); len(hashes) > 0 {
		if _, exists, hashErr := s.syncManager.HasTorrentByAnyHash(ctx, instanceID, hashes); hashErr == nil && exists {
			attemptedNames[normName] = struct{}{}
			return "season pack already in qBittorrent"
		}
	}
	if hold, waits := s.cooldowns.wait(ctx, s.listingSeasonPack(ctx, res.Title, res.InfoHashV1, res.InfoHashV2, []int{instanceID})); waits {
		if hold.scope != models.SeasonPackCooldownTorrent {
			attemptedNames[normName] = struct{}{}
		}
		return ensembleHoldReason(hold.forGood, false)
	}
	attemptedNames[normName] = struct{}{}
	return ""
}

func ensembleHoldReason(forGood, blocked bool) string {
	if blocked {
		return "season pack on the blocklist"
	}
	if forGood {
		return "season pack skipped after a failed add"
	}
	return "season pack in cooldown"
}

func (s *Service) ensemblePackAdmissible(title string, key ensembleGroupKey) bool {
	candidate := s.matcher().readName(title)
	return isTVSeasonPack(candidate.release) && !candidate.unresolvedSeason() &&
		!isSeasonRangePack(title) &&
		s.stringNormalizer.Normalize(candidate.release.Title) == key.normalizedTitle &&
		(key.season == 0 || candidate.release.Series == key.season)
}

func (s *Service) recordEnsembleOutcome(ctx context.Context, state *searchRunState, candidate searchCandidate, processedAt time.Time, reason runresult.Reason, detail string) {
	s.appendSearchResult(ctx, state, candidate.source, candidateResult(candidate.torrent, reason, detail, processedAt))
	s.finishSearchCandidate(ctx, state, candidate.source, 0, reason.Class() == ClassFailed)
}
