// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"errors"
	"fmt"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/pkg/infohash"
)

type injection struct {
	*sourceReader
	candidates    *candidateLookup
	placement     *placement
	singleAdd     singleAdd
	cooldowns     *seasonPackCooldowns
	seasonPackAdd seasonPackAdder
}

func newInjection(
	candidates *candidateLookup,
	placement *placement,
	cooldowns *seasonPackCooldowns,
	syncManager singleAddSync,
	adder *Adder,
	aligner *Aligner,
	partialPool *partialPoolCoordinator,
	packs seasonPackAdder,
) *injection {
	return &injection{
		sourceReader:  candidates.sourceReader,
		candidates:    candidates,
		placement:     placement,
		cooldowns:     cooldowns,
		seasonPackAdd: packs,
		singleAdd: singleAdd{
			sourceReader: candidates.sourceReader,
			placement:    placement,
			syncManager:  syncManager,
			adder:        adder,
			aligner:      aligner,
			partialPool:  partialPool,
		},
	}
}

func (s *injection) inject(ctx context.Context, req *CrossSeedRequest) (*CrossSeedResponse, error) {
	ctx = withRouteRun(ctx)
	if req.TorrentData == "" {
		return nil, errors.New("torrent_data is required")
	}

	torrentBytes, err := decodeTorrentData(req.TorrentData)
	if err != nil {
		return nil, fmt.Errorf("failed to decode torrent data: %w", err)
	}

	meta, err := ParseTorrentMetadataWithInfo(torrentBytes)
	if err != nil {
		return nil, fmt.Errorf("failed to parse torrent: %w", err)
	}
	torrentHash := primaryTorrentHash(meta)
	sourceView := s.readApplyTarget(meta.Name, meta.Files, requestHasSearchDecision(req))
	if req.SearchDecision.catalog() {
		if meta.Info == nil || !meta.Info.HasV1() {
			return nil, errors.New("file evidence requires a v1 target torrent")
		}
		if req.ManualTargetHash != "" {
			return nil, errors.New("file evidence cannot be used as a manual decision")
		}
		if err := validateCatalogTarget(req.SearchDecision, meta.HashV1, meta.Files); err != nil {
			return nil, err
		}
		sourceView, err = s.readCatalogRelease(meta.Name, meta.Files, req.SearchDecision.Catalog.Family)
		if err != nil {
			return nil, err
		}
	}

	sourceRelease := sourceView.release

	findReq := &FindCandidatesRequest{
		TorrentName:            meta.Name,
		TargetRelease:          sourceView,
		TargetInstanceIDs:      req.TargetInstanceIDs,
		FindIndividualEpisodes: req.FindIndividualEpisodes,
		ManualTargetHash:       req.ManualTargetHash,
		SearchDecision:         req.SearchDecision.clone(),
		sourceFilter:           req.sourceFilter,
	}
	if req.ManualTargetHash != "" {
		log.Info().
			Str("torrentName", meta.Name).
			Stringer("torrentHash", torrentHash).
			Str("manualTargetHash", req.ManualTargetHash).
			Msg("[CROSSSEED] Manual match: applying against user-chosen target")
	}
	candidatesResp, err := s.candidates.find(ctx, findReq, nil)
	if sourceTurnRefusal(err) != nil {
		return nil, err
	}
	if err != nil {
		return nil, fmt.Errorf("failed to find candidates: %w", err)
	}

	isDiscLayout, discMarker := isDiscLayoutTorrent(meta.Files)

	response := &CrossSeedResponse{
		Results: make([]InstanceCrossSeedResult, 0),
		TorrentInfo: &TorrentInfo{
			season:     sourceView.season,
			Name:       meta.Name,
			Hash:       torrentHash.String(),
			TotalFiles: len(meta.Files),
			Size:       max(0, sourceFilesTotalSize(meta.Files)),
			DiscLayout: isDiscLayout,
			DiscMarker: discMarker,
		},
	}

	addedTo := map[int]struct{}{}
	s.placement.sortSourceInstancesFirst(ctx, candidatesResp.Candidates)
	for _, candidate := range candidatesResp.Candidates {
		result := s.singleAdd.process(ctx, candidate, torrentBytes, torrentHash, meta.HashV2, meta.Name, req, sourceRelease, meta.Files, meta.Info, addedTo)
		response.Results = append(response.Results, result)
		if result.Success {
			addedTo[cmp.Or(result.CrossSeedInstanceID, result.InstanceID)] = struct{}{}
			response.Success = true
			if candidate.titleRescue {
				response.titleRescueUsed = true
			}
		}
	}

	if len(candidatesResp.Candidates) == 0 {
		for _, instance := range candidatesResp.searched {
			response.Results = append(response.Results, req.resultWithoutCandidate(ctx, instance, candidatesResp.readErr))
		}
	}

	if !response.Success && candidatesResp.seasonPackUsableEpisodes > 0 &&
		!requestRequiresSearchVerification(req) && !req.SearchDecision.catalog() {
		s.maybeDivertSeasonPack(ctx, req, meta.Name, torrentHash, response)
	}

	return response, nil
}

func (req *CrossSeedRequest) resultWithoutCandidate(ctx context.Context, instance *models.Instance, readErr error) InstanceCrossSeedResult {
	result := InstanceCrossSeedResult{
		InstanceID:   instance.ID,
		InstanceName: instance.Name,
		Status:       runresult.NoMatch,
		Message:      "No matching torrents found with required files",
	}
	if req.linkedReads != nil && readErr != nil {
		req.linkedReads.note(ctx, instance, readErr)
		result.Status, result.Message = runresult.Error, fmt.Sprintf("Failed to read %s: %v", instance.Name, readErr)
	}
	return result
}

func requestRequiresSearchVerification(req *CrossSeedRequest) bool {
	if req == nil {
		return false
	}
	return searchDecisionRequiresVerification(req.SearchDecision)
}

func requestHasSearchDecision(req *CrossSeedRequest) bool {
	return req != nil && req.SearchDecision.admitted()
}

func (s *injection) maybeDivertSeasonPack(ctx context.Context, req *CrossSeedRequest, torrentName string, torrentHash infohash.Hash, response *CrossSeedResponse) {
	settings, err := s.GetAutomationSettings(ctx)
	if err != nil || settings == nil || !settings.SeasonPackAutomationEnabled {
		return
	}
	pack := s.seasonPackIdentity(torrentName, torrentHash, s.linkEligibleInstances(ctx, req.TargetInstanceIDs))
	pack.waits = req.waitsOutSeasonPackCooldown
	instanceIDs := req.TargetInstanceIDs
	if pack.waits {
		addTo, skipped := s.cooldowns.skip(ctx, pack, response)
		if skipped {
			return
		}
		if addTo != nil {
			pack.eligible = addTo
			instanceIDs = make([]int, 0, len(addTo))
			for _, instance := range addTo {
				instanceIDs = append(instanceIDs, instance.ID)
			}
		}
	}

	response.seasonPackTried = true
	resp, err := s.seasonPackAdd.applySeasonPack(ctx, seasonPackRequest{
		name:        torrentName,
		torrentData: req.TorrentData,
		instanceIDs: instanceIDs,
		indexer:     req.IndexerName,
		autonomous:  true,

		linkedReads: req.linkedReads,
	})
	if err != nil {
		log.Warn().Err(err).Str("torrentName", torrentName).Msg("Season pack diversion failed")
		return
	}
	s.cooldowns.record(ctx, pack, resp)
	if resp == nil || !resp.outcome.Applied() {
		if resp != nil {
			log.Debug().
				Str("torrentName", torrentName).
				Str("reason", resp.outcome.Code()).
				Msg("Season pack diversion did not apply")
			response.seasonPackHeldForGood = seasonPackHeldForGood(resp)
			if req.linkedReads != nil && resp.outcome.ClientFailed() {
				instanceID := cmp.Or(resp.instanceID, req.TargetInstanceIDs[0])
				s.putSeasonPackResult(ctx, response, InstanceCrossSeedResult{InstanceID: instanceID, Status: resp.outcome.Reason(), Message: resp.message})
			}
		}
		return
	}

	response.Success = true
	s.putSeasonPackResult(ctx, response, s.seasonPackAddedResult(ctx, torrentName, resp))
}

func (s *injection) putSeasonPackResult(ctx context.Context, response *CrossSeedResponse, result InstanceCrossSeedResult) {
	for i := range response.Results {
		if response.Results[i].InstanceID == result.InstanceID {
			result.InstanceName = response.Results[i].InstanceName
			response.Results[i] = result
			return
		}
	}
	if inst, instErr := s.instanceStore.Get(ctx, result.InstanceID); instErr == nil && inst != nil {
		result.InstanceName = inst.Name
	}
	response.Results = append(response.Results, result)
}

func (s *sourceReader) seasonPackAddedResult(ctx context.Context, torrentName string, result *seasonPackApplyResult) InstanceCrossSeedResult {
	added := InstanceCrossSeedResult{
		recheck:        result.recheck,
		InstanceID:     result.instanceID,
		Success:        true,
		Status:         runresult.Added,
		Message:        fmt.Sprintf("Season pack assembled from local episodes (%d/%d matched)", result.matched, result.total),
		MatchedTorrent: &MatchedTorrent{Name: torrentName},
	}
	if result.addedInstanceID != 0 && result.addedInstanceID != result.instanceID {
		added.CrossSeedInstanceID = result.addedInstanceID
		if inst, instErr := s.instanceStore.Get(ctx, result.addedInstanceID); instErr == nil && inst != nil {
			added.CrossSeedInstanceName = inst.Name
		}
	}
	return added
}
