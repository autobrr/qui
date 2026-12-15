// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"slices"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

type candidateSync interface {
	fileListReader
	recoverySync
}

type candidateLookup struct {
	*sourceReader
	syncManager candidateSync
}

type candidateQuery struct {
	req            *FindCandidatesRequest
	m              matcher
	targetSide     namedRelease
	seasonedSide   namedRelease
	searchDecision searchDecisionProvenance
	packTitles     []string
	packAliases    []string
	packSettings   *models.CrossSeedAutomationSettings
}

type instanceFilter struct {
	torrentByHash        map[string]*qbt.Torrent
	candidateHashes      []string
	titleRescueHash      string
	structureRelaxedHash string
	sameSeason           []*qbt.Torrent
}

func (s *candidateLookup) find(ctx context.Context, req *FindCandidatesRequest, snapshots *automationSnapshots) (*FindCandidatesResponse, error) {
	start := time.Now()

	if req.TorrentName == "" {
		return nil, errors.New("torrent_name is required")
	}

	if req.SearchDecision.catalog() {
		return s.findCatalogCandidate(ctx, req)
	}
	if req.ManualTargetHash != "" {
		return s.findManualTargetCandidate(ctx, req)
	}

	q := s.newCandidateQuery(ctx, req)

	var instances []*models.Instance
	if snapshots != nil {
		instances = snapshots.instances
	} else {
		var err error
		instances, err = s.resolveInstances(ctx, normalizeInstanceIDs(req.TargetInstanceIDs))
		if err != nil {
			return nil, err
		}
	}

	response := &FindCandidatesResponse{
		SourceTorrent: &TorrentInfo{
			Name: req.TorrentName,
		},
		searched:   instances,
		Candidates: make([]CrossSeedCandidate, 0),
	}

	totalCandidates := 0
	for _, instance := range instances {
		totalCandidates += s.findInInstance(ctx, q, instance, snapshots, response)
	}

	logFindCandidates(req, len(instances), totalCandidates, time.Since(start))

	return response, nil
}

func (s *candidateLookup) newCandidateQuery(ctx context.Context, req *FindCandidatesRequest) *candidateQuery {
	m := s.matcher()
	targetSide := req.TargetRelease
	if targetSide.release == nil {
		targetSide = s.matcher().readName(req.TorrentName)
	}
	seasonedSide := targetSide.seasoned()
	seasonedTarget := seasonedSide.release
	searchDecision := req.SearchDecision

	q := &candidateQuery{
		req:            req,
		m:              m,
		targetSide:     targetSide,
		seasonedSide:   seasonedSide,
		searchDecision: searchDecision,
		packTitles:     m.appendNormalizedReleaseTitles(nil, seasonedTarget, targetSide.rawName),
		packAliases:    slices.Concat(searchDecision.SourceTitles, searchDecision.CandidateTitles),
	}
	if isTVSeasonPack(seasonedTarget) && !seasonedSide.unresolvedSeason() {
		var err error
		if q.packSettings, err = s.savedAutomationSettings(ctx); err != nil {
			log.Warn().Err(err).Str("targetTitle", req.TorrentName).Msg("[CROSSSEED] Season pack usable episodes not counted")
		}
	}
	return q
}

func (s *candidateLookup) findInInstance(ctx context.Context, q *candidateQuery, instance *models.Instance, snapshots *automationSnapshots, response *FindCandidatesResponse) int {
	instanceID := instance.ID
	torrents, ok := s.instanceTorrents(ctx, instance, snapshots)
	if !ok {
		return 0
	}

	filter := s.filterInstanceTorrents(ctx, q, instanceID, torrents)

	if len(filter.sameSeason) > 0 {
		usable := s.usableEpisodes(instanceID, q.seasonedSide, filter.sameSeason, q.packSettings, q.packAliases)
		response.seasonPackUsableEpisodes = max(response.seasonPackUsableEpisodes, usable)
	}

	if len(filter.candidateHashes) == 0 {
		return 0
	}

	matchedTorrents, titleRescueTorrent, matchTypeCounts := s.matchInstanceCandidates(ctx, q, instance, filter)

	if len(matchedTorrents) == 0 && titleRescueTorrent != nil {
		matchedTorrents = append(matchedTorrents, titleRescueTorrent)
		matchTypeCounts["size"] = 1
	}

	if len(matchedTorrents) == 0 {
		return 0
	}

	response.Candidates = append(response.Candidates, CrossSeedCandidate{
		InstanceID:   instanceID,
		InstanceName: instance.Name,
		Torrents:     matchedTorrents,
		MatchType:    topCandidateMatchType(matchTypeCounts),
		titleRescue:  titleRescueTorrent != nil && len(matchedTorrents) == 1 && matchedTorrents[0].Hash == filter.titleRescueHash,
	})
	return len(matchedTorrents)
}

func (s *candidateLookup) instanceTorrents(ctx context.Context, instance *models.Instance, snapshots *automationSnapshots) ([]*qbt.Torrent, bool) {
	instanceID := instance.ID
	var torrents []*qbt.Torrent
	if snapshots != nil {
		torrents = snapshots.torrents[instanceID]
	}
	if torrents != nil {
		return torrents, true
	}

	torrents, err := s.syncManager.GetTorrentRefs(ctx, instanceID, qbittorrent.TorrentRefFilter{})
	if err != nil {
		log.Warn().
			Int("instanceID", instanceID).
			Str("instanceName", instance.Name).
			Err(err).
			Msg("Failed to get torrents from instance, skipping")
		return nil, false
	}

	if !s.gate.recoverErrored {
		return torrents, true
	}

	if recoverErr := recoverErroredTorrents(ctx, s.syncManager, instanceID, torrents); recoverErr != nil {
		log.Warn().Err(recoverErr).Int("instanceID", instanceID).Msg("Failed to recover errored torrents")
	}

	torrents, err = s.syncManager.GetTorrentRefs(ctx, instanceID, qbittorrent.TorrentRefFilter{Completed: true})
	if err != nil {
		log.Warn().
			Int("instanceID", instanceID).
			Str("instanceName", instance.Name).
			Err(err).
			Msg("Failed to re-get torrents from instance after recovery, skipping")
		return nil, false
	}
	return torrents, true
}

func (s *candidateLookup) filterInstanceTorrents(ctx context.Context, q *candidateQuery, instanceID int, torrents []*qbt.Torrent) instanceFilter {
	filter := instanceFilter{
		torrentByHash:   make(map[string]*qbt.Torrent, len(torrents)),
		candidateHashes: make([]string, 0, len(torrents)),
	}

	var sourceTitleBuf [16]string
	for _, torrent := range torrents {
		if s.sourceGate().check(instanceID, torrent, q.req.sourceFilter) != sourcePass {
			continue
		}

		hashKey := torrent.Hash
		if hashKey == "" {
			continue
		}
		if !s.admitInstanceTorrent(ctx, q, instanceID, torrent, &filter, sourceTitleBuf[:0]) {
			continue
		}

		if _, exists := filter.torrentByHash[hashKey]; exists {
			continue
		}

		filter.torrentByHash[hashKey] = torrent
		filter.candidateHashes = append(filter.candidateHashes, hashKey)
	}
	return filter
}

func (s *candidateLookup) admitInstanceTorrent(ctx context.Context, q *candidateQuery, instanceID int, torrent *qbt.Torrent, filter *instanceFilter, sourceTitleBuf []string) bool {
	m := q.m
	searchDecision := q.searchDecision
	hashKey := torrent.Hash
	isSearchSource := searchDecision.admitted() &&
		searchDecision.SourceInstanceID == instanceID &&
		searchDecision.SourceHash.Is(hashKey)
	var sourceSide namedRelease
	if isSearchSource {
		sourceSide = s.deriveSearchSourceRelease(ctx, s.syncManager, instanceID, torrent)
	} else {
		sourceSide = s.matcher().readName(torrent.Name)
	}

	if q.packSettings != nil && m.heldEpisodeOfSeason(sourceSide, q.seasonedSide.release.Series, q.packTitles, q.packAliases, sourceTitleBuf) {
		filter.sameSeason = append(filter.sameSeason, torrent)
	}

	if reject, _ := rejectSeasonPackFromEpisode(q.targetSide.release, sourceSide.release); reject {
		return false
	}

	if !isSearchSource {
		return m.matchVerdict(sourceSide, q.targetSide, matchEvidence{}, matchPolicy{IndividualEpisodes: q.req.FindIndividualEpisodes}).Matched
	}

	if !m.downloadReadsAsListing(searchDecision, sourceSide, q.seasonedSide, q.req.FindIndividualEpisodes) {
		log.Debug().
			Str("targetTitle", q.req.TorrentName).
			Str("listing", searchDecision.SearchCandidateName).
			Str("existingTorrent", torrent.Name).
			Msg("[CROSSSEED] Downloaded torrent does not read as the listing that search judged")
		return false
	}
	_, _, mappedEpisode := applyEpisodeMap(sourceSide, q.targetSide, searchDecision.EpisodeMap)
	if mappedEpisode != "" || searchDecision.Relaxed.has(differenceSeason) || searchDecision.Relaxed.has(differenceEpisode) {
		filter.structureRelaxedHash = hashKey
	}
	if searchDecision.Class == searchCandidateClassTitleRescue {
		filter.titleRescueHash = hashKey
	}
	return true
}

func (s *candidateLookup) matchInstanceCandidates(ctx context.Context, q *candidateQuery, instance *models.Instance, filter instanceFilter) ([]*qbt.Torrent, *qbt.Torrent, map[string]int) {
	instanceID := instance.ID
	candidates := make([]*qbt.Torrent, 0, len(filter.torrentByHash))
	for _, t := range filter.torrentByHash {
		candidates = append(candidates, t)
	}
	filesByHash := batchLoadCandidateFiles(ctx, s.syncManager, instanceID, candidates, qbittorrent.FileListRead{})

	var matchedTorrents []*qbt.Torrent
	var titleRescueTorrent *qbt.Torrent
	matchTypeCounts := make(map[string]int)

	for _, hashKey := range filter.candidateHashes {
		torrent := filter.torrentByHash[hashKey]
		candidateFiles, ok := filesByHash[hashKey]
		if !ok || len(candidateFiles) == 0 {
			continue
		}

		candidateRead := s.readSeason(torrent.Name, candidateFiles)
		target := q.seasonedSide.withMovieTitle(candidateRead.release)
		candidateRelease := withTitleNumeralSeason(candidateRead.release, target.release)
		matchType := q.m.getMatchTypeFromTitle(target.release, candidateRelease, candidateFiles)
		if matchType == "" && hashKey == filter.structureRelaxedHash {
			matchType = "size"
		}
		if matchType == "" && hashKey != filter.titleRescueHash {
			continue
		}
		if hashKey == filter.titleRescueHash {
			titleRescueTorrent = torrent
			continue
		}

		matchedTorrents = append(matchedTorrents, torrent)
		matchTypeCounts[matchType]++
		log.Trace().
			Str("targetTitle", q.req.TorrentName).
			Str("existingTorrent", torrent.Name).
			Int("instanceID", instanceID).
			Str("instanceName", instance.Name).
			Str("matchType", matchType).
			Msg("Found matching torrent with required files")
	}
	return matchedTorrents, titleRescueTorrent, matchTypeCounts
}

func topCandidateMatchType(matchTypeCounts map[string]int) string {
	candidateMatchType := "release-match"
	var topCount int
	for mt, count := range matchTypeCounts {
		if count > topCount {
			topCount = count
			candidateMatchType = mt
		}
	}
	return candidateMatchType
}

func logFindCandidates(req *FindCandidatesRequest, instancesSearched, totalCandidates int, elapsed time.Duration) {
	matchLevel := zerolog.DebugLevel
	if totalCandidates == 0 {
		matchLevel = zerolog.TraceLevel
	}
	log.WithLevel(matchLevel).
		Str("targetTitle", req.TorrentName).
		Str("sourceIndexer", req.SourceIndexer).
		Int("instancesSearched", instancesSearched).
		Int("totalMatches", totalCandidates).
		Msg("Found existing torrents matching title")

	if elapsed > 200*time.Millisecond {
		log.Debug().
			Str("targetTitle", req.TorrentName).
			Str("sourceIndexer", req.SourceIndexer).
			Int("instancesSearched", instancesSearched).
			Int("totalMatches", totalCandidates).
			Dur("elapsed", elapsed).
			Msg("FindCandidates completed")
	}
}

func batchLoadCandidateFiles(ctx context.Context, syncManager fileListReader, instanceID int, torrents []*qbt.Torrent, read qbittorrent.FileListRead) map[string]qbt.TorrentFiles {
	if len(torrents) == 0 {
		return nil
	}

	seen := make(map[string]struct{}, len(torrents))
	hashes := make([]string, 0, len(torrents))
	for _, torrent := range torrents {
		if torrent.Progress < 1.0 {
			continue
		}
		hash := torrent.Hash
		if hash == "" {
			continue
		}
		if _, exists := seen[hash]; exists {
			continue
		}
		seen[hash] = struct{}{}
		hashes = append(hashes, hash)
	}

	if len(hashes) == 0 {
		return nil
	}

	filesByHash, err := syncManager.GetTorrentFilesBatch(ctx, instanceID, hashes, read)
	if err != nil {
		log.Warn().
			Int("instanceID", instanceID).
			Int("hashCount", len(hashes)).
			Err(err).
			Msg("Failed to batch load torrent files for candidate selection")
		return nil
	}

	return filesByHash
}
