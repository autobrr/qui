// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"fmt"
	"iter"
	"strings"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

func (s *Service) AutobrrApply(ctx context.Context, req *AutobrrApplyRequest) (*CrossSeedResponse, error) {
	ctx = withRouteRun(ctx)
	startedAt := time.Now().UTC()
	if req == nil {
		return nil, fmt.Errorf("%w: request is required", ErrInvalidRequest)
	}
	if strings.TrimSpace(req.TorrentData) == "" {
		err := fmt.Errorf("%w: torrentData is required", ErrInvalidRequest)
		s.notifyWebhookApply(ctx, req, nil, err, startedAt)
		return nil, err
	}
	targetInstanceIDs := normalizeInstanceIDs(req.InstanceIDs)
	if len(req.InstanceIDs) > 0 && len(targetInstanceIDs) == 0 {
		err := fmt.Errorf("%w: instanceIds must contain at least one positive integer", ErrInvalidRequest)
		s.notifyWebhookApply(ctx, req, nil, err, startedAt)
		return nil, err
	}

	settings, err := s.GetAutomationSettings(ctx)
	if err != nil {
		s.notifyWebhookApply(ctx, req, nil, err, startedAt)
		return nil, err
	}

	crossReq := defaultsFor(triggerWebhook, settings).request(req.TorrentData, req.Indexer)
	crossReq.TargetInstanceIDs = targetInstanceIDs
	if req.Category != "" {
		crossReq.Category = req.Category
	}
	if req.StartPaused != nil {
		crossReq.StartPaused = req.StartPaused
	}
	if len(req.Tags) > 0 {
		crossReq.Tags = req.Tags
	}
	if req.FindIndividualEpisodes != nil {
		crossReq.FindIndividualEpisodes = *req.FindIndividualEpisodes
	}

	var resp *CrossSeedResponse
	if req.TorrentName == "" {
		resp, err = s.injection.inject(ctx, crossReq)
		if err == nil && !resp.seasonPackTried && foundNoDirectMatch(resp) {
			err = s.applyNamelessSeasonPack(ctx, crossReq, settings, resp)
		}
	} else {
		resp, err = s.applyAutobrrAnnouncement(ctx, req.TorrentName, crossReq, settings)
	}
	if err != nil {
		if resp == nil || !resp.Success {
			s.notifyWebhookApply(ctx, req, resp, err, startedAt)
			return nil, err
		}
		log.Warn().Err(err).Msg("AutobrrApply completed with partial instance errors")
	}

	log.Debug().
		Ints("targetInstanceIDs", targetInstanceIDs).
		Bool("globalTarget", len(targetInstanceIDs) == 0).
		Bool("success", resp.Success).
		Int("resultCount", len(resp.Results)).
		Msg("AutobrrApply completed cross-seed request")

	for _, r := range resp.Results {
		log.Debug().
			Int("instanceID", r.InstanceID).
			Str("instanceName", r.InstanceName).
			Bool("success", r.Success).
			Stringer("status", r.Status).
			Str("message", r.Message).
			Msg("AutobrrApply instance result")
	}

	s.notifyWebhookApply(ctx, req, resp, err, startedAt)

	return resp, nil
}

func (s *Service) applyAutobrrAnnouncement(ctx context.Context, announcedName string, baseRequest *CrossSeedRequest, settings *models.CrossSeedAutomationSettings) (*CrossSeedResponse, error) {
	torrentBytes, err := decodeTorrentData(baseRequest.TorrentData)
	if err != nil {
		return nil, fmt.Errorf("failed to decode autobrr torrent data: %w", err)
	}
	meta, err := ParseTorrentMetadataWithInfo(torrentBytes)
	if err != nil {
		return nil, fmt.Errorf("failed to parse autobrr torrent data: %w", err)
	}
	if meta.Info == nil || meta.Info.TotalLength() <= 0 {
		return &CrossSeedResponse{}, nil
	}

	instances, err := s.resolveInstances(ctx, baseRequest.TargetInstanceIDs)
	if err != nil {
		return nil, err
	}
	announced := s.readSeason(announcedName, meta.Files)
	matches := s.findAutobrrAnnouncementMatches(ctx, announced, meta.Info.TotalLength(), instances, baseRequest, settings)
	if len(matches) == 0 {
		input := newWebhookCheckInput(announced, uint64(meta.Info.TotalLength()), baseRequest.FindIndividualEpisodes, settings, instances)
		return s.webhookSeasonPackApply(ctx, input, baseRequest)
	}

	return s.invokeBoundAnnouncementMatches(ctx, matches, func(match boundAnnouncementMatch) *CrossSeedRequest {
		request := *baseRequest
		request.TargetInstanceIDs = []int{match.instanceID}
		request.SearchDecision = match.decision
		return &request
	})
}

func (s *Service) findAutobrrAnnouncementMatches(ctx context.Context, candidate namedRelease, actualSize int64, instances []*models.Instance, request *CrossSeedRequest, settings *models.CrossSeedAutomationSettings) []boundAnnouncementMatch {
	aliasTitles, episodeMap := s.announceAliasTitles(ctx, candidate.rawName, DetermineContentType(candidate.release).ContentType)
	if lookup := s.autobrrHeldLookup(ctx, candidate, actualSize, instances, aliasTitles); lookup != nil {
		defer lookup.refreshStale()
		for _, instance := range instances {
			if err, ok := lookup.readErrors[instance.ID]; ok {
				log.Warn().Err(err).Int("instanceID", instance.ID).Msg("Failed to get torrents while planning autobrr apply")
			}
		}
		matches := s.findAutobrrHeldAnnouncementMatches(ctx, candidate, actualSize, instances, request, settings, aliasTitles, episodeMap, lookup)
		if len(matches) == 0 && lookup.awaitDueSyncs(ctx) {
			matches = s.findAutobrrHeldAnnouncementMatches(ctx, candidate, actualSize, instances, request, settings, aliasTitles, episodeMap, lookup)
		}
		sortBoundAnnouncementMatches(matches)
		return matches
	}

	matches := make([]boundAnnouncementMatch, 0, len(instances))
	for _, instance := range instances {
		torrents, err := s.syncManager.GetCachedInstanceTorrents(ctx, instance.ID)
		if err != nil {
			log.Warn().Err(err).Int("instanceID", instance.ID).Msg("Failed to get torrents while planning autobrr apply")
			continue
		}
		sources := s.autobrrApplySources(instance.ID, torrents, settings)
		sourceReads := s.readLocalTorrents(ctx, instance.ID, sources)
		matches = s.appendAutobrrAnnouncementMatches(ctx, matches, instance, sources, sourceReads, nil, candidate, actualSize, request, settings, aliasTitles, episodeMap)
	}

	sortBoundAnnouncementMatches(matches)
	return matches
}

func (s *Service) autobrrHeldLookup(ctx context.Context, candidate namedRelease, actualSize int64, instances []*models.Instance, aliasTitles []string) *heldLookup {
	if s.heldTitles == nil {
		return nil
	}
	if len(s.matcher().titleKeys(candidate)) == 0 && len(aliasTitles) == 0 {
		return nil
	}
	lookup := s.heldTitles.lookup(ctx, heldTitlesQuery{announced: candidate, size: actualSize, everyInstance: true}, instances)
	if lookup == nil {
		return nil
	}
	lookup.addTitles(aliasTitles)
	return lookup
}

func (s *Service) findAutobrrHeldAnnouncementMatches(
	ctx context.Context,
	candidate namedRelease,
	actualSize int64,
	instances []*models.Instance,
	request *CrossSeedRequest,
	settings *models.CrossSeedAutomationSettings,
	aliasTitles []string,
	episodeMap *models.EpisodeMap,
	lookup *heldLookup,
) []boundAnnouncementMatch {
	candidates := lookup.candidates()
	matches := make([]boundAnnouncementMatch, 0, len(candidates))
	for _, instance := range instances {
		found, ok := candidates[instance.ID]
		if !ok {
			continue
		}
		torrents := found.sorted()
		if len(torrents) == 0 {
			continue
		}
		sources := s.autobrrApplyFilteredTorrents(instance.ID, torrents, settings)
		sourceReads := s.readLocalTorrents(ctx, instance.ID, sources)
		matches = s.appendAutobrrAnnouncementMatches(ctx, matches, instance, sources, sourceReads, found.alternateTitles, candidate, actualSize, request, settings, aliasTitles, episodeMap)
	}
	return matches
}

func (s *Service) appendAutobrrAnnouncementMatches(
	ctx context.Context,
	matches []boundAnnouncementMatch,
	instance *models.Instance,
	sources iter.Seq[*qbt.Torrent],
	sourceReads localReads,
	sourceAlternates map[*qbt.Torrent][]string,
	candidate namedRelease,
	actualSize int64,
	request *CrossSeedRequest,
	settings *models.CrossSeedAutomationSettings,
	aliasTitles []string,
	episodeMap *models.EpisodeMap,
) []boundAnnouncementMatch {
	for torrent := range sources {
		sourceSize := searchSourceSize(torrent)
		if sourceSize <= 0 {
			continue
		}
		decision := s.classifyWebhookAnnouncementSource(ctx, instance.ID, torrent, candidate, actualSize, announcementMatchPolicy{
			findIndividualEpisodes: request.FindIndividualEpisodes,
			rescueTitleMismatches:  settings.RescueTitleMismatches && !request.SkipRecheck,
			allowUnknownSize:       false,
			skipRecheck:            request.SkipRecheck,
			candidateTitles:        aliasTitles,
			sourceTitles:           sourceAlternates[torrent],
			episodeMap:             episodeMap,
			sourceReads:            sourceReads,
		})
		if !decision.replayable || !decision.decision.Accepted {
			continue
		}
		provenance := decision.decision.provenance()
		if request.SkipRecheck && searchDecisionRequiresVerification(provenance) {
			continue
		}
		matches = append(matches, boundAnnouncementMatch{
			instanceID:   instance.ID,
			instanceName: instance.Name,
			torrent:      torrent,
			decision:     provenance.bindSource(instance.ID, parseHash(torrent.Hash)),
		})
	}
	return matches
}

func (s *Service) autobrrApplySources(instanceID int, torrents []qbittorrent.CrossInstanceTorrentView, settings *models.CrossSeedAutomationSettings) iter.Seq[*qbt.Torrent] {
	gate := s.sourceGate()
	filter := defaultsFor(triggerWebhook, settings).sourceFilter
	return func(yield func(*qbt.Torrent) bool) {
		for torrent := range viewTorrents(torrents) {
			if gate.check(instanceID, torrent, filter) == sourcePass && !yield(torrent) {
				return
			}
		}
	}
}

func (s *Service) autobrrApplyFilteredTorrents(instanceID int, torrents []*qbt.Torrent, settings *models.CrossSeedAutomationSettings) iter.Seq[*qbt.Torrent] {
	gate := s.sourceGate()
	filter := defaultsFor(triggerWebhook, settings).sourceFilter
	return func(yield func(*qbt.Torrent) bool) {
		for _, torrent := range torrents {
			if gate.check(instanceID, torrent, filter) == sourcePass && !yield(torrent) {
				return
			}
		}
	}
}
