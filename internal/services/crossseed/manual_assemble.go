// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/rls"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/packoutcome"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/pkg/infohash"
	"github.com/autobrr/qui/pkg/releases"
)

type ManualAssembleRequest struct {
	InstanceID   int      `json:"instance_id"`
	TorrentData  string   `json:"torrent_data"`
	TargetHashes []string `json:"target_hashes"`
	Category     string   `json:"category"`
	Tags         []string `json:"tags"`
}

type ManualAssembleTarget struct {
	Hash   string `json:"hash"`
	Name   string `json:"name"`
	Reason string `json:"reason"`
}

type ManualAssembleResponse struct {
	Ready           bool                   `json:"ready"`
	Applied         bool                   `json:"applied"`
	Reason          string                 `json:"reason"`
	Message         string                 `json:"message"`
	Targets         []ManualAssembleTarget `json:"targets"`
	MatchedEpisodes int                    `json:"matched_episodes"`
	TotalEpisodes   int                    `json:"total_episodes"`
	Coverage        float64                `json:"coverage"`
	LinkedBytes     int64                  `json:"linked_bytes"`
	MissingBytes    int64                  `json:"missing_bytes"`
	Destination     string                 `json:"destination"`
	DefaultCategory string                 `json:"default_category"`
	LinkMode        string                 `json:"link_mode"`
}

func manualAssemblyUnavailable(inst *models.Instance) (packoutcome.Outcome, bool) {
	if len(filterLinkEligible([]*models.Instance{inst})) != 0 {
		return packoutcome.Outcome{}, false
	}
	switch {
	case !models.FilesystemCapabilitiesOf(inst).Write:
		return packoutcome.ManualNoFilesystemAccess, true
	case !inst.UseHardlinks && !inst.UseReflinks:
		return packoutcome.ManualNoLinkMode, true
	default:
		return packoutcome.ManualNoBaseDirectory, true
	}
}

type manualAssemblePlan struct {
	response *ManualAssembleResponse
	refusal  packoutcome.Outcome
	prep     *seasonPackPrep
	instance *models.Instance
	route    *candidateRoute
	build    *seasonPackPlanBuild
	episodes map[episodeIdentity]episodeMatch
}

func (s *Service) CheckManualAssemble(ctx context.Context, req *ManualAssembleRequest) (*ManualAssembleResponse, error) {
	plan, err := s.planManualAssemble(ctx, req)
	if err != nil {
		return nil, err
	}
	return plan.response, nil
}

func (s *Service) ApplyManualAssemble(ctx context.Context, req *ManualAssembleRequest) (*ManualAssembleResponse, error) {
	if len(targetHashKeys(req.TargetHashes)) < 2 {
		return nil, fmt.Errorf("%w: assembly requires at least two target hashes", ErrInvalidRequest)
	}
	planned, err := s.planManualAssemble(ctx, req)
	if err != nil {
		return nil, err
	}
	resp, prep, inst := planned.response, planned.prep, planned.instance
	receiverID := planned.route.receiverOf(inst.ID)
	if !resp.Ready {
		s.recordApplyRun(ctx, prep.meta.Name, planned.refusal, resp.Message, inst.ID, receiverID, resp.MatchedEpisodes, resp.TotalEpisodes, resp.Coverage, resp.LinkMode)
		return resp, nil
	}
	check, refusal := s.adder.Check(ctx, receiverID, AddFacts{ManualAssembly: true}, collectHashes(prep.meta)...)
	if refusal != nil {
		if refusal.Status != runresult.Exists {
			return nil, refusal.Err
		}
		resp.Ready, resp.Reason = false, packoutcome.AlreadyExists.Code()
		s.recordApplyRun(ctx, prep.meta.Name, packoutcome.AlreadyExists, "", inst.ID, receiverID, resp.MatchedEpisodes, resp.TotalEpisodes, resp.Coverage, resp.LinkMode)
		return resp, nil
	}
	if err := createSeasonPackTree(ctx, planned.build); err != nil {
		outcome := packoutcome.LinkFailed
		if errors.Is(err, errLayoutMismatch) {
			outcome = packoutcome.LayoutMismatch
		}
		resp.Ready, resp.Reason, resp.Message = false, outcome.Code(), err.Error()
		s.recordApplyRun(ctx, prep.meta.Name, outcome, resp.Message, inst.ID, receiverID, resp.MatchedEpisodes, resp.TotalEpisodes, resp.Coverage, resp.LinkMode)
		return resp, nil //nolint:nilerr // resp reports the link failure as link_failed
	}
	tree := planned.build.tree
	resp.Destination, _ = seasonPackSavePath(planned.route, planned.build.backend.Paths(), tree.BaseDir, tree.SavePath)
	result, err := s.addSeasonPack(ctx, prep, inst, planned.route, check, planned.build, planned.episodes, req.Category, req.Tags, resp.LinkMode, prep.meta.Name)
	if err != nil {
		return nil, err
	}
	resp.Applied, resp.Reason, resp.Message = result.outcome.Applied(), result.answerReason(), result.message
	return resp, nil
}

func (s *Service) planManualAssemble(ctx context.Context, req *ManualAssembleRequest) (*manualAssemblePlan, error) {
	if req.InstanceID <= 0 {
		return nil, fmt.Errorf("%w: instance_id must be a positive integer", ErrInvalidRequest)
	}
	torrentBytes, err := decodeTorrentData(req.TorrentData)
	if err != nil {
		return nil, fmt.Errorf("%w: invalid torrent data: %w", ErrInvalidRequest, err)
	}
	meta, err := ParseTorrentMetadataWithInfo(torrentBytes)
	if err != nil {
		return nil, fmt.Errorf("%w: invalid torrent: %w", ErrInvalidRequest, err)
	}
	packRelease := s.readSeason(meta.Name, meta.Files).seasonPack()
	if !isTVSeasonPack(packRelease) {
		return nil, fmt.Errorf("%w: upload is not a season pack", ErrInvalidRequest)
	}
	inst, err := s.instanceStore.Get(ctx, req.InstanceID)
	if err != nil {
		return nil, err
	}
	if inst == nil {
		return nil, fmt.Errorf("%w: instance not found", ErrInvalidRequest)
	}
	settings, err := s.GetAutomationSettings(ctx)
	if err != nil {
		return nil, err
	}
	route, inst, routeStatus, routeMessage, routeRefused, err := s.placement.manualAssembleRoute(ctx, inst)
	if err != nil {
		return nil, err
	}
	prep := &seasonPackPrep{
		manual: true, rejected: make(map[string]string), settings: settings,
		meta: meta, torrentBytes: torrentBytes, packName: meta.Name, packRelease: packRelease,
		packEpisodes: s.matcher().extractPackEpisodes(meta.Files, packRelease),
	}
	prep.totalEpisodes = len(prep.packEpisodes)
	resp := &ManualAssembleResponse{
		Targets: []ManualAssembleTarget{}, TotalEpisodes: prep.totalEpisodes,
		LinkMode: determineLinkMode([]*models.Instance{inst}, inst.ID),
	}
	planned := &manualAssemblePlan{response: resp, prep: prep, instance: inst, route: route}
	for _, file := range meta.Files {
		resp.MissingBytes += file.Size
	}
	if routeRefused {
		planned.refuse(seasonPackRouteOutcome(routeStatus), routeMessage)
		return planned, nil
	}
	if prep.totalEpisodes == 0 {
		planned.refuse(packoutcome.ManualNoEpisodeFiles, "")
		return planned, nil
	}
	cached, err := s.syncManager.GetCachedInstanceTorrents(ctx, inst.ID)
	if err != nil {
		return nil, err
	}
	torrents := make(map[string]*qbt.Torrent, len(cached))
	for _, view := range cached {
		if view.Torrent != nil {
			torrents[view.Hash] = view.Torrent
		}
	}
	hashes := targetHashKeys(req.TargetHashes)
	var candidates map[episodeIdentity][]episodeMatch
	if len(hashes) == 0 {
		target, category, err := s.manualWholeTorrentTarget(ctx, inst.ID, torrentBytes, meta.Files, packRelease)
		if err != nil {
			return nil, err
		}
		if target != nil {
			resp.Targets = append(resp.Targets, *target)
			resp.DefaultCategory = category
			return planned, nil
		}
		candidates = s.matchEpisodeCandidatesDetailed(inst.ID, cached, prep.packName, packRelease, prep.packEpisodes, settings, nil)
	} else {
		candidates = s.manualTargetCandidates(inst.ID, prep, hashes, torrents, packRelease)
	}
	if unavailable, refused := manualAssemblyUnavailable(inst); refused {
		planned.refuse(unavailable, "")
		return planned, nil
	}
	plan, episodes, planErr := s.planSeasonPack(ctx, prep, inst, route, candidates, resp.LinkMode, "")
	if planErr != nil && !errors.Is(planErr, errLayoutMismatch) {
		return nil, planErr
	}
	resp.Targets = appendManualAssembleTargets(resp.Targets, hashes, prep.rejected, torrents, episodes)
	resp.MatchedEpisodes = len(episodes)
	resp.Coverage = float64(len(episodes)) / float64(prep.totalEpisodes)
	resp.DefaultCategory = s.placement.resolveSeasonPackCategory(ctx, prep, "", episodes)
	planned.setPlanResult(plan, planErr)
	planned.build, planned.episodes = plan, episodes
	return planned, nil
}

func (s *placement) manualAssembleRoute(ctx context.Context, inst *models.Instance) (route *candidateRoute, source *models.Instance, status runresult.Reason, message string, refused bool, err error) {
	route, routeErr := s.routeOf(ctx, inst.ID, nil)
	switch {
	case routeErr != nil && route == nil:
		return nil, nil, status, "", false, routeErr
	case routeErr != nil:
		status, message = routeFailure(routeErr)
		return route, inst, status, message, true, nil
	case route != nil:
		if status, message, refused = s.loadSource(ctx, route, inst.ID); !refused {
			inst = route.source
		}
	}
	return route, inst, status, message, refused, nil
}

func (s *Service) manualWholeTorrentTarget(ctx context.Context, instanceID int, torrentBytes []byte, packFiles qbt.TorrentFiles, packRelease *rls.Release) (*ManualAssembleTarget, string, error) {
	proposals, err := s.ManualMatchProposals(ctx, instanceID, torrentBytes, infohash.Hash{})
	if err != nil {
		return nil, "", err
	}
	usableFiles := func(files qbt.TorrentFiles) qbt.TorrentFiles {
		return slices.DeleteFunc(slices.Clone(files), func(file qbt.TorrentFile) bool {
			return shouldIgnoreFile(file.Name, normalizerForService(s))
		})
	}
	uploadFiles := usableFiles(packFiles)
	for _, proposal := range proposals.Proposals {
		files, err := s.syncManager.GetTorrentFilesBatch(ctx, instanceID, []string{proposal.Hash}, qbittorrent.FileListRead{})
		if err != nil {
			return nil, "", err
		}
		match := s.matcher().getMatchTypeWithReason(s.releaseCache.Parse(proposal.Name), packRelease, files[proposal.Hash], packFiles, defaultSizeMismatchTolerancePercent)
		_, unmatched := matchSourceFilesToCandidates(uploadFiles, usableFiles(files[proposal.Hash]))
		if match.MatchType != "" && len(uploadFiles) > 0 && len(unmatched) == 0 {
			return &ManualAssembleTarget{Hash: proposal.Hash, Name: proposal.Name}, proposal.Category, nil
		}
	}
	return nil, "", nil
}

func (s *Service) manualTargetCandidates(instanceID int, prep *seasonPackPrep, hashes []string, torrents map[string]*qbt.Torrent, packRelease *rls.Release) map[episodeIdentity][]episodeMatch {
	candidates := make(map[episodeIdentity][]episodeMatch)
	for _, hash := range hashes {
		torrent, found := torrents[hash]
		if !found {
			prep.rejected[hash] = "target_not_found"
			continue
		}
		id, release, reason := s.manualTargetIdentity(instanceID, torrent, packRelease)
		if reason != "" {
			prep.rejected[hash] = reason
			continue
		}
		candidates[id] = append(candidates[id], episodeMatch{
			manual: true, torrentHash: hash, contentPath: torrent.ContentPath,
			category: torrent.Category, release: release,
		})
	}
	return candidates
}

func (s *Service) manualTargetIdentity(instanceID int, torrent *qbt.Torrent, packRelease *rls.Release) (episodeIdentity, *rls.Release, string) {
	switch s.sourceGate().check(instanceID, torrent, sourceFilter{}) {
	case sourceIncomplete:
		return episodeIdentity{}, nil, "incomplete"
	case sourceScheduledDelete:
		return episodeIdentity{}, nil, "scheduled_delete"
	case sourceErrored:
		return episodeIdentity{}, nil, "errored"
	case sourceMovingOrChecking:
		return episodeIdentity{}, nil, "not_settled"
	default:
	}
	parsed := s.releaseCache.Parse(torrent.Name)
	if parsed == nil {
		return episodeIdentity{}, nil, "no_episode_identity"
	}
	id := episodeIdentity{series: parsed.Series, episode: parsed.Episode}
	if releases.IsEpisodeRange(parsed) {
		id = rangeEpisodeIdentity(parsed)
	} else if id.episode <= 0 {
		return episodeIdentity{}, nil, "no_episode_identity"
	}
	clone := *parsed
	id.series = cmp.Or(id.series, packRelease.Series)
	clone.Series = id.series
	return id, &clone, ""
}

func appendManualAssembleTargets(targets []ManualAssembleTarget, hashes []string, rejected map[string]string, torrents map[string]*qbt.Torrent, episodes map[episodeIdentity]episodeMatch) []ManualAssembleTarget {
	selected := make(map[string]struct{}, len(episodes))
	for _, episode := range episodes {
		selected[episode.torrentHash] = struct{}{}
	}
	if len(hashes) == 0 {
		hashes = slices.Sorted(maps.Keys(selected))
	}
	for _, hash := range hashes {
		reason := rejected[hash]
		if _, ok := selected[hash]; !ok && reason == "" {
			reason = "not_paired"
		}
		var name string
		if torrent := torrents[hash]; torrent != nil {
			name = torrent.Name
		}
		targets = append(targets, ManualAssembleTarget{Hash: hash, Name: name, Reason: reason})
	}
	return targets
}

func (p *manualAssemblePlan) refuse(refusal packoutcome.Outcome, message string) {
	p.refusal = refusal
	p.response.Reason, p.response.Message = refusal.Code(), message
}

func (p *manualAssemblePlan) setPlanResult(plan *seasonPackPlanBuild, planErr error) {
	resp := p.response
	if plan != nil {
		resp.LinkedBytes = plan.linkedBytes
		resp.MissingBytes = plan.totalBytes - plan.linkedBytes
		if plan.plan != nil {
			resp.Destination, _ = seasonPackSavePath(p.route, plan.backend.Paths(), plan.plan.BaseDir, plan.plan.SavePath)
		}
	}
	switch {
	case errors.Is(planErr, errUnsafePieceBoundary):
		p.refuse(packoutcome.ManualUnsafePieceBoundary, planErr.Error())
	case planErr != nil:
		p.refuse(packoutcome.LayoutMismatch, planErr.Error())
	default:
		resp.Ready = true
	}
}

func targetHashKeys(values []string) []string {
	seen := make(map[string]struct{}, len(values))
	keys := make([]string, 0, len(values))
	for _, value := range values {
		key := strings.TrimSpace(value)
		if hash, err := infohash.Parse(key); err == nil {
			key = hash.String()
		}
		if _, dup := seen[key]; dup || key == "" {
			continue
		}
		seen[key] = struct{}{}
		keys = append(keys, key)
	}
	return keys
}
