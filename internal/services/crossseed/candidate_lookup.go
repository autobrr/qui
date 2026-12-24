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
	"github.com/autobrr/qui/pkg/infohash"
)

type candidateSync interface {
	fileListReader
	recoverySync
}

type candidateLookup struct {
	*sourceReader
	syncManager candidateSync
}

func (s *candidateLookup) find(ctx context.Context, req *FindCandidatesRequest, snapshots *automationSnapshots) (*FindCandidatesResponse, error) {
	start := time.Now()
	m := s.matcher()

	if req.TorrentName == "" {
		return nil, errors.New("torrent_name is required")
	}

	if req.SearchDecision.catalog() {
		return s.findCatalogCandidate(ctx, req)
	}
	if req.ManualTargetHash != "" {
		return s.findManualTargetCandidate(ctx, req)
	}

	targetSide := req.TargetRelease
	if targetSide.release == nil {
		targetSide = s.matcher().readName(req.TorrentName)
	}
	seasonedSide := targetSide.seasoned()
	seasonedTarget := seasonedSide.release
	searchDecision := req.SearchDecision

	packTitles := m.appendNormalizedReleaseTitles(nil, seasonedTarget, targetSide.rawName)
	packAliasTitles := slices.Concat(searchDecision.SourceTitles, searchDecision.CandidateTitles)
	queryKeys, emptyTarget := candidateQueryTitleKeys(m, targetSide, packTitles, packAliasTitles)
	var packSettings *models.CrossSeedAutomationSettings
	if isTVSeasonPack(seasonedTarget) && !seasonedSide.unresolvedSeason() {
		var err error
		if packSettings, err = s.savedAutomationSettings(ctx); err != nil {
			log.Warn().Err(err).Str("targetTitle", req.TorrentName).Msg("[CROSSSEED] Season pack usable episodes not counted")
		}
	}

	sourceTorrentInfo := &TorrentInfo{
		Name: req.TorrentName,
	}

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
		SourceTorrent: sourceTorrentInfo,
		searched:      instances,
		Candidates:    make([]CrossSeedCandidate, 0),
	}

	totalCandidates := 0

	scan := candidateInstanceScan{
		req:             req,
		matcher:         m,
		targetSide:      targetSide,
		seasonedSide:    seasonedSide,
		packTitles:      packTitles,
		packAliasTitles: packAliasTitles,
		packSettings:    packSettings,
		queryKeys:       queryKeys,
		emptyTarget:     emptyTarget,
	}

	for _, instance := range instances {
		instanceID := instance.ID
		result, err := s.scanInstanceCandidates(ctx, instance, scan, snapshots)
		if err != nil {
			response.readErr = err
			continue
		}

		if len(result.sameSeason) > 0 {
			usable := s.usableEpisodes(instanceID, seasonedSide, result.sameSeason, packSettings, packAliasTitles)
			response.seasonPackUsableEpisodes = max(response.seasonPackUsableEpisodes, usable)
		}

		if len(result.candidateHashes) == 0 {
			continue
		}

		if candidate, ok := s.matchInstanceCandidates(ctx, instance, &scan, result); ok {
			response.Candidates = append(response.Candidates, candidate)
			totalCandidates += len(candidate.Torrents)
		}
	}

	matchLevel := zerolog.DebugLevel
	if totalCandidates == 0 {
		matchLevel = zerolog.TraceLevel
	}
	log.WithLevel(matchLevel).
		Str("targetTitle", req.TorrentName).
		Str("sourceIndexer", req.SourceIndexer).
		Int("instancesSearched", len(instances)).
		Int("totalMatches", totalCandidates).
		Msg("Found existing torrents matching title")

	elapsed := time.Since(start)
	if elapsed > 200*time.Millisecond {
		log.Debug().
			Str("targetTitle", req.TorrentName).
			Str("sourceIndexer", req.SourceIndexer).
			Int("instancesSearched", len(instances)).
			Int("totalMatches", totalCandidates).
			Dur("elapsed", elapsed).
			Msg("FindCandidates completed")
	}

	return response, nil
}

func (s *candidateLookup) matchInstanceCandidates(
	ctx context.Context,
	instance *models.Instance,
	scan *candidateInstanceScan,
	result candidateInstanceScanResult,
) (CrossSeedCandidate, bool) {
	instanceID := instance.ID
	candidates := make([]*qbt.Torrent, 0, len(result.torrentByHash))
	for _, t := range result.torrentByHash {
		candidates = append(candidates, t)
	}
	filesByHash := batchLoadCandidateFiles(ctx, s.syncManager, instanceID, candidates, qbittorrent.FileListRead{})

	var matchedTorrents []*qbt.Torrent
	var titleRescueTorrent *qbt.Torrent
	matchTypeCounts := make(map[string]int)

	for _, hashKey := range result.candidateHashes {
		torrent := result.torrentByHash[hashKey]
		candidateFiles, ok := filesByHash[hashKey]
		if !ok || len(candidateFiles) == 0 {
			continue
		}

		candidateRead := s.readSeason(torrent.Name, candidateFiles)
		target := scan.seasonedSide.withMovieTitle(candidateRead.release)
		candidateRelease := withTitleNumeralSeason(candidateRead.release, target.release)
		matchType := scan.matcher.getMatchTypeFromTitle(target.release, candidateRelease, candidateFiles)
		if matchType == "" && hashKey == result.structureRelaxedHash {
			matchType = "size"
		}
		if matchType == "" && hashKey != result.titleRescueHash {
			continue
		}
		if hashKey == result.titleRescueHash {
			titleRescueTorrent = torrent
			continue
		}

		matchedTorrents = append(matchedTorrents, torrent)
		matchTypeCounts[matchType]++
		log.Trace().
			Str("targetTitle", scan.req.TorrentName).
			Str("existingTorrent", torrent.Name).
			Int("instanceID", instanceID).
			Str("instanceName", instance.Name).
			Str("matchType", matchType).
			Msg("Found matching torrent with required files")
	}

	if len(matchedTorrents) == 0 && titleRescueTorrent != nil {
		matchedTorrents = append(matchedTorrents, titleRescueTorrent)
		matchTypeCounts["size"] = 1
	}

	if len(matchedTorrents) == 0 {
		return CrossSeedCandidate{}, false
	}
	return CrossSeedCandidate{
		InstanceID:   instanceID,
		InstanceName: instance.Name,
		Torrents:     matchedTorrents,
		MatchType:    topCandidateMatchType(matchTypeCounts),
		titleRescue:  titleRescueTorrent != nil && len(matchedTorrents) == 1 && matchedTorrents[0].Hash == result.titleRescueHash,
	}, true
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

type candidateInstanceScan struct {
	req             *FindCandidatesRequest
	matcher         matcher
	targetSide      namedRelease
	seasonedSide    namedRelease
	packTitles      []string
	packAliasTitles []string
	packSettings    *models.CrossSeedAutomationSettings
	queryKeys       []string
	emptyTarget     bool
}

type candidateInstanceScanResult struct {
	torrentByHash        map[string]*qbt.Torrent
	candidateHashes      []string
	sameSeason           []*qbt.Torrent
	titleRescueHash      string
	structureRelaxedHash string
}

func (s *candidateLookup) scanInstanceCandidates(
	ctx context.Context,
	instance *models.Instance,
	scan candidateInstanceScan,
	snapshots *automationSnapshots,
) (candidateInstanceScanResult, error) {
	var result candidateInstanceScanResult
	var sourceTitleBuf [16]string
	instanceID := instance.ID

	if idx := snapshots.instanceIndex(instanceID); idx != nil {
		var searchSourceHash infohash.Hash
		if scan.req.SearchDecision.admitted() && scan.req.SearchDecision.SourceInstanceID == instanceID {
			searchSourceHash = scan.req.SearchDecision.SourceHash
		}
		var indexBuf [16]int
		indices := idx.appendCandidateIndices(indexBuf[:0], scan.queryKeys, scan.emptyTarget, searchSourceHash)
		for _, entryIdx := range indices {
			s.considerCandidateTorrent(ctx, instanceID, idx.torrents[entryIdx], scan, &result, sourceTitleBuf[:0])
		}
		return result, nil
	}

	torrents, err := s.loadInstanceTorrents(ctx, instance, snapshots)
	if err != nil {
		return result, err
	}

	for _, torrent := range torrents {
		s.considerCandidateTorrent(ctx, instanceID, torrent, scan, &result, sourceTitleBuf[:0])
	}
	return result, nil
}

func (s *candidateLookup) loadInstanceTorrents(ctx context.Context, instance *models.Instance, snapshots *automationSnapshots) ([]*qbt.Torrent, error) {
	instanceID := instance.ID
	var torrents []*qbt.Torrent
	if snapshots != nil {
		torrents = snapshots.torrents[instanceID]
	}
	if torrents != nil {
		return torrents, nil
	}

	var err error
	torrents, err = s.syncManager.GetTorrentRefs(ctx, instanceID, qbittorrent.TorrentRefFilter{})
	if err != nil {
		log.Warn().
			Int("instanceID", instanceID).
			Str("instanceName", instance.Name).
			Err(err).
			Msg("Failed to get torrents from instance, skipping")
		return nil, err
	}

	if !s.gate.recoverErrored {
		return torrents, nil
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
		return nil, err
	}
	return torrents, nil
}

func (s *candidateLookup) considerCandidateTorrent(
	ctx context.Context,
	instanceID int,
	torrent *qbt.Torrent,
	scan candidateInstanceScan,
	result *candidateInstanceScanResult,
	sourceTitleBuf []string,
) {
	if s.sourceGate().check(instanceID, torrent, scan.req.sourceFilter) != sourcePass {
		return
	}

	hashKey := torrent.Hash
	if hashKey == "" {
		return
	}
	searchDecision := scan.req.SearchDecision
	isSearchSource := searchDecision.admitted() &&
		searchDecision.SourceInstanceID == instanceID &&
		searchDecision.SourceHash.Is(hashKey)

	var sourceSide namedRelease
	if isSearchSource {
		sourceSide = s.deriveSearchSourceRelease(ctx, s.syncManager, instanceID, torrent)
	} else {
		sourceSide = scan.matcher.readName(torrent.Name)
	}

	if scan.packSettings != nil && scan.matcher.heldEpisodeOfSeason(sourceSide, scan.seasonedSide.release.Series, scan.packTitles, scan.packAliasTitles, sourceTitleBuf) {
		result.sameSeason = append(result.sameSeason, torrent)
	}

	if reject, _ := rejectSeasonPackFromEpisode(scan.targetSide.release, sourceSide.release); reject {
		return
	}

	if isSearchSource {
		if !scan.matcher.downloadReadsAsListing(searchDecision, sourceSide, scan.seasonedSide, scan.req.FindIndividualEpisodes) {
			log.Debug().
				Str("targetTitle", scan.req.TorrentName).
				Str("listing", searchDecision.SearchCandidateName).
				Str("existingTorrent", torrent.Name).
				Msg("[CROSSSEED] Downloaded torrent does not read as the listing that search judged")
			return
		}
		_, _, mappedEpisode := applyEpisodeMap(sourceSide, scan.targetSide, searchDecision.EpisodeMap)
		if mappedEpisode != "" || searchDecision.Relaxed.has(differenceSeason) || searchDecision.Relaxed.has(differenceEpisode) {
			result.structureRelaxedHash = hashKey
		}
		if searchDecision.Class == searchCandidateClassTitleRescue {
			result.titleRescueHash = hashKey
		}
	} else if !scan.matcher.matchVerdict(sourceSide, scan.targetSide, matchEvidence{}, matchPolicy{IndividualEpisodes: scan.req.FindIndividualEpisodes}).Matched {
		return
	}

	if _, exists := result.torrentByHash[hashKey]; exists {
		return
	}
	if result.torrentByHash == nil {
		result.torrentByHash = make(map[string]*qbt.Torrent)
	}

	result.torrentByHash[hashKey] = torrent
	result.candidateHashes = append(result.candidateHashes, hashKey)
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
