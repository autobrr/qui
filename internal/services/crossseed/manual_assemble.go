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

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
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

func manualAssemblyUnavailableReason(inst *models.Instance) string {
	if len(filterLinkEligible([]*models.Instance{inst})) != 0 {
		return ""
	}
	switch {
	case !models.FilesystemCapabilitiesOf(inst).Write:
		return "no_filesystem_access"
	case !inst.UseHardlinks && !inst.UseReflinks:
		return "no_link_mode"
	default:
		return "no_base_directory"
	}
}

type manualAssemblePlan struct {
	response *ManualAssembleResponse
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
		s.recordApplyRun(ctx, prep.meta.Name, resp.Reason, resp.Message, inst.ID, receiverID, resp.MatchedEpisodes, resp.TotalEpisodes, resp.Coverage, resp.LinkMode)
		return resp, nil
	}
	check, refusal := s.adder.Check(ctx, receiverID, AddFacts{ManualAssembly: true}, collectHashes(prep.meta)...)
	if refusal != nil {
		if refusal.Status != runresult.Exists {
			return nil, refusal.Err
		}
		resp.Ready, resp.Reason = false, "already_exists"
		s.recordApplyRun(ctx, prep.meta.Name, resp.Reason, "", inst.ID, receiverID, resp.MatchedEpisodes, resp.TotalEpisodes, resp.Coverage, resp.LinkMode)
		return resp, nil
	}
	if err := createSeasonPackTree(ctx, planned.build); err != nil {
		resp.Ready, resp.Reason, resp.Message = false, "link_failed", err.Error()
		if errors.Is(err, errLayoutMismatch) {
			resp.Reason = "layout_mismatch"
		}
		s.recordApplyRun(ctx, prep.meta.Name, resp.Reason, resp.Message, inst.ID, receiverID, resp.MatchedEpisodes, resp.TotalEpisodes, resp.Coverage, resp.LinkMode)
		return resp, nil //nolint:nilerr // resp reports the link failure as link_failed
	}
	tree := planned.build.tree
	resp.Destination, _ = seasonPackSavePath(planned.route, planned.build.backend.Paths(), tree.BaseDir, tree.SavePath)
	result, err := s.addSeasonPack(ctx, prep, inst, planned.route, check, planned.build, planned.episodes, req.Category, req.Tags, resp.LinkMode, prep.meta.Name)
	if err != nil {
		return nil, err
	}
	resp.Applied, resp.Reason, resp.Message = result.applied, result.reason, result.message
	return resp, nil
}

func (s *Service) planManualAssemble(ctx context.Context, req *ManualAssembleRequest) (*manualAssemblePlan, error) {
	if req.InstanceID <= 0 {
		return nil, fmt.Errorf("%w: instance_id must be a positive integer", ErrInvalidRequest)
	}
	torrentBytes, err := s.decodeTorrentData(req.TorrentData)
	if err != nil {
		return nil, fmt.Errorf("%w: invalid torrent data: %w", ErrInvalidRequest, err)
	}
	meta, err := ParseTorrentMetadataWithInfo(torrentBytes)
	if err != nil {
		return nil, fmt.Errorf("%w: invalid torrent: %w", ErrInvalidRequest, err)
	}
	packRelease := s.matcher().parseSeasonPackName(meta.Name)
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
	route, routeErr := s.routeOf(ctx, inst.ID)
	var (
		routeStatus  runresult.Reason
		routeMessage string
		routeRefused bool
	)
	switch {
	case routeErr != nil && route == nil:
		return nil, routeErr
	case routeErr != nil:
		routeStatus, routeMessage = routeFailure(routeErr)
		routeRefused = true
	case route != nil:
		if routeStatus, routeMessage, routeRefused = s.loadSource(ctx, route, inst.ID); !routeRefused {
			inst = route.source
		}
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
		resp.Reason, resp.Message = seasonPackRouteReason(routeStatus), routeMessage
		return planned, nil
	}
	if prep.totalEpisodes == 0 {
		resp.Reason = "no_episode_files"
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
		proposals, err := s.ManualMatchProposals(ctx, inst.ID, torrentBytes, infohash.Hash{})
		if err != nil {
			return nil, err
		}
		usableFiles := func(files qbt.TorrentFiles) qbt.TorrentFiles {
			return slices.DeleteFunc(slices.Clone(files), func(file qbt.TorrentFile) bool {
				return shouldIgnoreFile(file.Name, normalizerForService(s))
			})
		}
		uploadFiles := usableFiles(meta.Files)
		for _, proposal := range proposals.Proposals {
			files, err := s.syncManager.GetTorrentFilesBatch(ctx, inst.ID, []string{proposal.Hash}, qbittorrent.FileListRead{})
			if err != nil {
				return nil, err
			}
			match := s.matcher().getMatchTypeWithReason(s.releaseCache.Parse(proposal.Name), packRelease, files[proposal.Hash], meta.Files, defaultSizeMismatchTolerancePercent)
			_, unmatched := matchSourceFilesToCandidates(uploadFiles, usableFiles(files[proposal.Hash]))
			if match.MatchType != "" && len(uploadFiles) > 0 && len(unmatched) == 0 {
				resp.Targets = append(resp.Targets, ManualAssembleTarget{Hash: proposal.Hash, Name: proposal.Name})
				resp.DefaultCategory = proposal.Category
				return planned, nil
			}
		}
		candidates = s.matchEpisodeCandidatesDetailed(inst.ID, cached, prep.packName, packRelease, prep.packEpisodes, settings, nil)
	} else {
		candidates = make(map[episodeIdentity][]episodeMatch)
		for _, hash := range hashes {
			torrent, found := torrents[hash]
			if !found {
				prep.rejected[hash] = "target_not_found"
				continue
			}
			switch s.sourceGate().check(inst.ID, torrent, sourceFilter{}) {
			case sourceIncomplete:
				prep.rejected[hash] = "incomplete"
				continue
			case sourceScheduledDelete:
				prep.rejected[hash] = "scheduled_delete"
				continue
			case sourceErrored:
				prep.rejected[hash] = "errored"
				continue
			case sourceMovingOrChecking:
				prep.rejected[hash] = "not_settled"
				continue
			default:
			}
			parsed := s.releaseCache.Parse(torrent.Name)
			if parsed == nil {
				prep.rejected[hash] = "no_episode_identity"
				continue
			}
			id := episodeIdentity{series: parsed.Series, episode: parsed.Episode}
			if releases.IsEpisodeRange(parsed) {
				id = rangeEpisodeIdentity(parsed)
			} else if id.episode <= 0 {
				prep.rejected[hash] = "no_episode_identity"
				continue
			}
			clone := *parsed
			id.series = cmp.Or(id.series, packRelease.Series)
			clone.Series = id.series
			candidates[id] = append(candidates[id], episodeMatch{
				manual: true, torrentHash: hash, contentPath: torrent.ContentPath,
				category: torrent.Category, release: &clone,
			})
		}
	}
	if reason := manualAssemblyUnavailableReason(inst); reason != "" {
		resp.Reason = reason
		return planned, nil
	}
	plan, episodes, planErr := s.planSeasonPack(ctx, prep, inst, route, candidates, resp.LinkMode, "")
	if planErr != nil && !errors.Is(planErr, errLayoutMismatch) {
		return nil, planErr
	}
	selected := make(map[string]struct{}, len(episodes))
	for _, episode := range episodes {
		selected[episode.torrentHash] = struct{}{}
	}
	if len(hashes) == 0 {
		hashes = slices.Sorted(maps.Keys(selected))
	}
	for _, hash := range hashes {
		reason := prep.rejected[hash]
		if _, ok := selected[hash]; !ok && reason == "" {
			reason = "not_paired"
		}
		var name string
		if torrent := torrents[hash]; torrent != nil {
			name = torrent.Name
		}
		resp.Targets = append(resp.Targets, ManualAssembleTarget{Hash: hash, Name: name, Reason: reason})
	}
	resp.MatchedEpisodes = len(episodes)
	resp.Coverage = float64(len(episodes)) / float64(prep.totalEpisodes)
	resp.DefaultCategory = s.resolveSeasonPackCategory(ctx, prep, "", episodes)
	if plan != nil {
		resp.LinkedBytes = plan.linkedBytes
		resp.MissingBytes = plan.totalBytes - plan.linkedBytes
		if plan.plan != nil {
			resp.Destination, _ = seasonPackSavePath(route, plan.backend.Paths(), plan.plan.BaseDir, plan.plan.SavePath)
		}
	}
	if planErr != nil {
		resp.Reason, resp.Message = "layout_mismatch", planErr.Error()
		if errors.Is(planErr, errUnsafePieceBoundary) {
			resp.Reason = "unsafe_piece_boundary"
		}
	} else {
		resp.Ready = true
	}
	planned.build, planned.episodes = plan, episodes
	return planned, nil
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
