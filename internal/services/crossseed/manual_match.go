// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"slices"
	"strings"
	"sync"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/rls"
	"github.com/rs/zerolog/log"
	"golang.org/x/sync/errgroup"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/packoutcome"
	"github.com/autobrr/qui/internal/services/crossseedroute"
	"github.com/autobrr/qui/pkg/infohash"
)

const manualMatchType = "manual"

const (
	manualMatchCoarseLimit   = 60
	manualMatchProposalLimit = 10
)

func (s *candidateLookup) findManualTargetCandidate(ctx context.Context, req *FindCandidatesRequest) (*FindCandidatesResponse, error) {
	instanceIDs := normalizeInstanceIDs(req.TargetInstanceIDs)
	if len(instanceIDs) != 1 {
		return nil, fmt.Errorf("%w: manual match requires exactly one target instance", ErrInvalidRequest)
	}
	instanceID := instanceIDs[0]

	instance, err := s.instanceStore.Get(ctx, instanceID)
	if err != nil {
		return nil, fmt.Errorf("failed to get instance: %w", err)
	}
	torrents, err := s.syncManager.GetTorrentRefs(ctx, instanceID, qbittorrent.TorrentRefFilter{})
	if err != nil {
		return nil, fmt.Errorf("failed to get torrents: %w", err)
	}

	want := parseHash(req.ManualTargetHash)
	for _, torrent := range torrents {
		if !torrentHasHash(torrent, want) {
			continue
		}
		switch s.sourceGate().check(instanceID, torrent, sourceFilter{}) {
		case sourceIncomplete:
			return nil, fmt.Errorf("%w: manual match target %q is not complete", ErrTorrentNotComplete, torrent.Name)
		case sourceScheduledDelete:
			return nil, ErrSourceScheduledDelete
		case sourceErrored:
			return nil, ErrSourceErrored
		case sourceMovingOrChecking:
			return nil, ErrSourceNotSettled
		default:
		}
		return &FindCandidatesResponse{
			SourceTorrent: &TorrentInfo{Name: req.TorrentName},
			Candidates: []CrossSeedCandidate{{
				InstanceID:   instanceID,
				InstanceName: instance.Name,
				Torrents:     []*qbt.Torrent{torrent},
				MatchType:    manualMatchType,
			}},
		}, nil
	}
	return nil, fmt.Errorf("%w: manual match target not found in instance", ErrTorrentNotFound)
}

type ManualMatchProposal struct {
	Hash              string  `json:"hash"`
	Name              string  `json:"name"`
	Size              int64   `json:"size"`
	Category          string  `json:"category"`
	EffectiveSavePath string  `json:"effective_save_path"`
	OverlapBytes      int64   `json:"overlap_bytes"`
	OverlapFraction   float64 `json:"overlap_fraction"`
}

type ManualMatchProposalsResponse struct {
	PackMode                  bool                  `json:"pack_mode"`
	PackEpisodeCount          int                   `json:"pack_episode_count"`
	AssemblyUnavailableReason string                `json:"assembly_unavailable_reason"`
	ProposalLimit             int                   `json:"proposal_limit"`
	ProposalsTruncated        bool                  `json:"proposals_truncated"`
	SourceName                string                `json:"source_name"`
	SourceSize                int64                 `json:"source_size"`
	SourceFileCount           int                   `json:"source_file_count"`
	DefaultTags               []string              `json:"default_tags"`
	PinnedCategory            string                `json:"pinned_category"`
	Proposals                 []ManualMatchProposal `json:"proposals"`
}

func (s *Service) ManualMatchProposalsFromBase64(ctx context.Context, instanceID int, torrentData string, requested infohash.Hash) (*ManualMatchProposalsResponse, error) {
	torrentBytes, err := decodeTorrentData(torrentData)
	if err != nil {
		return nil, fmt.Errorf("%w: failed to decode torrent data: %w", ErrInvalidRequest, err)
	}
	return s.ManualMatchProposals(ctx, instanceID, torrentBytes, requested)
}

func (s *Service) ManualMatchProposals(ctx context.Context, instanceID int, torrentBytes []byte, requested infohash.Hash) (*ManualMatchProposalsResponse, error) {
	meta, err := ParseTorrentMetadataWithInfo(torrentBytes)
	if err != nil {
		return nil, fmt.Errorf("%w: failed to parse torrent: %w", ErrInvalidRequest, err)
	}

	sourceTotal, sourceSizes := manualSourceSizes(meta.Files)
	if sourceTotal <= 0 {
		return nil, fmt.Errorf("%w: uploaded torrent has no files", ErrInvalidRequest)
	}

	instance, err := s.instanceStore.Get(ctx, instanceID)
	if err != nil {
		return nil, fmt.Errorf("failed to get instance: %w", err)
	}
	views, err := s.syncManager.GetCachedInstanceTorrents(ctx, instanceID)
	if err != nil {
		return nil, fmt.Errorf("failed to get torrents: %w", err)
	}

	source := s.readSeason(meta.Name, meta.Files)
	pack := s.manualPackScope(instance, meta, source)
	shortlist, requestedTorrent := s.manualShortlist(instanceID, views, requested, sourceTotal, source.release)

	filesByHash := batchLoadCandidateFiles(ctx, s.syncManager, instanceID, shortlist, qbittorrent.FileListRead{})
	trackerDomain := ParseTorrentAnnounceDomain(torrentBytes)

	linkMode := instance != nil && (instance.UseReflinks || instance.UseHardlinks)
	proposals, linkTargets := s.buildManualProposals(shortlist, filesByHash, requested, sourceSizes, sourceTotal, linkMode, source.release, meta.Files, pack.proposalLimit)
	proposalsTruncated := len(proposals) > pack.proposalLimit || (pack.packMode && pack.packEpisodeCount > manualMatchCoarseLimit)
	proposals = trimManualProposals(proposals, pack.proposalLimit, requestedTorrent)
	if len(linkTargets) > 0 {
		s.placement.previewLinkSavePaths(ctx, instance, meta, trackerDomain, proposals, linkTargets, filesByHash)
	}

	defaultTags, pinnedCategory := s.manualDefaultTags(ctx)

	return &ManualMatchProposalsResponse{
		PackMode:                  pack.packMode,
		PackEpisodeCount:          pack.packEpisodeCount,
		AssemblyUnavailableReason: pack.assemblyUnavailable,
		ProposalLimit:             pack.proposalLimit,
		ProposalsTruncated:        proposalsTruncated,
		SourceName:                meta.Name,
		SourceSize:                sourceTotal,
		SourceFileCount:           len(meta.Files),
		DefaultTags:               defaultTags,
		PinnedCategory:            pinnedCategory,
		Proposals:                 proposals,
	}, nil
}

func manualSourceSizes(files qbt.TorrentFiles) (int64, map[int64]int) {
	var sourceTotal int64
	sourceSizes := make(map[int64]int, len(files))
	for _, f := range files {
		sourceTotal += f.Size
		sourceSizes[f.Size]++
	}
	return sourceTotal, sourceSizes
}

type manualPackScope struct {
	packMode            bool
	packEpisodeCount    int
	proposalLimit       int
	assemblyUnavailable string
}

func (s *Service) manualPackScope(instance *models.Instance, meta TorrentMetadata, source namedRelease) manualPackScope {
	packRelease := source.seasonPack()
	scope := manualPackScope{proposalLimit: manualMatchProposalLimit}
	if isTVSeasonPack(packRelease) {
		scope.packEpisodeCount = len(s.matcher().extractPackEpisodes(meta.Files, packRelease))
	}
	scope.packMode = isTVSeasonPack(source.release) && !source.unresolvedSeason() || scope.packEpisodeCount > 0
	if scope.packMode {
		scope.proposalLimit = min(manualMatchCoarseLimit, scope.packEpisodeCount+manualMatchProposalLimit)
		if unavailable, refused := manualAssemblyUnavailable(instance); refused {
			scope.assemblyUnavailable = unavailable.Code()
		}
		if scope.packEpisodeCount == 0 {
			scope.assemblyUnavailable = packoutcome.ManualNoEpisodeFiles.Code()
		}
	}
	return scope
}

type manualCoarseEntry struct {
	torrent *qbt.Torrent
	ratio   float64
	keep    bool
}

func (s *Service) manualShortlist(instanceID int, views []qbittorrent.CrossInstanceTorrentView, requested infohash.Hash, sourceTotal int64, source *rls.Release) ([]*qbt.Torrent, *qbt.Torrent) {
	sourceTitle := s.stringNormalizer.Normalize(source.Title)
	coarse := make([]manualCoarseEntry, 0, manualMatchCoarseLimit)
	var requestedTorrent *qbt.Torrent
	for _, view := range views {
		if view.Torrent == nil {
			continue
		}
		torrent := view.Torrent
		if torrentHasHash(torrent, requested) {
			requestedTorrent = torrent
			continue
		}
		if s.sourceGate().check(instanceID, torrent, sourceFilter{}) != sourcePass {
			continue
		}
		coarse = append(coarse, s.manualCoarseEntry(torrent, sourceTotal, source, sourceTitle))
	}
	slices.SortFunc(coarse, func(a, b manualCoarseEntry) int {
		return cmp.Compare(b.ratio, a.ratio)
	})

	shortlist := make([]*qbt.Torrent, 0, manualMatchCoarseLimit)
	if requestedTorrent != nil {
		shortlist = append(shortlist, requestedTorrent)
	}
	for _, entry := range coarse {
		if entry.keep && len(shortlist) < manualMatchCoarseLimit {
			shortlist = append(shortlist, entry.torrent)
		}
	}
	for _, entry := range coarse {
		if len(shortlist) >= manualMatchCoarseLimit {
			break
		}
		if !entry.keep {
			shortlist = append(shortlist, entry.torrent)
		}
	}
	return shortlist, requestedTorrent
}

func (s *Service) manualCoarseEntry(torrent *qbt.Torrent, sourceTotal int64, source *rls.Release, sourceTitle string) manualCoarseEntry {
	entry := manualCoarseEntry{torrent: torrent}
	if torrent.Size > 0 {
		entry.ratio = float64(min(torrent.Size, sourceTotal)) / float64(max(torrent.Size, sourceTotal))
	}
	if sourceTitle != "" {
		candidate := s.matcher().readName(torrent.Name).withMovieTitle(source)
		entry.keep = s.stringNormalizer.Normalize(candidate.release.Title) == sourceTitle
	}
	return entry
}

func (s *Service) buildManualProposals(
	shortlist []*qbt.Torrent,
	filesByHash map[string]qbt.TorrentFiles,
	requested infohash.Hash,
	sourceSizes map[int64]int,
	sourceTotal int64,
	linkMode bool,
	sourceRelease *rls.Release,
	sourceFiles qbt.TorrentFiles,
	proposalLimit int,
) ([]ManualMatchProposal, map[string]*qbt.Torrent) {
	linkTargets := make(map[string]*qbt.Torrent)
	proposals := make([]ManualMatchProposal, 0, proposalLimit+1)
	for _, torrent := range shortlist {
		candidateFiles := filesByHash[torrent.Hash]
		overlap := overlapBytesBySize(sourceSizes, candidateFiles)
		isRequested := torrentHasHash(torrent, requested)
		if overlap == 0 && !isRequested {
			continue
		}
		if linkMode && overlap > 0 &&
			s.matcher().getMatchTypeWithReason(s.readSeason(torrent.Name, candidateFiles).release, sourceRelease, candidateFiles, sourceFiles, defaultSizeMismatchTolerancePercent).MatchType != "" {
			linkTargets[torrent.Hash] = torrent
		}
		proposals = append(proposals, ManualMatchProposal{
			Hash:              torrent.Hash,
			Name:              torrent.Name,
			Size:              torrent.Size,
			Category:          torrent.Category,
			EffectiveSavePath: cmp.Or(rootlessDestDir(torrent, candidateFiles, false), torrent.SavePath),
			OverlapBytes:      overlap,
			OverlapFraction:   float64(overlap) / float64(sourceTotal),
		})
	}
	slices.SortFunc(proposals, func(a, b ManualMatchProposal) int {
		return cmp.Or(cmp.Compare(b.OverlapBytes, a.OverlapBytes), strings.Compare(a.Name, b.Name))
	})
	return proposals, linkTargets
}

func trimManualProposals(proposals []ManualMatchProposal, proposalLimit int, requestedTorrent *qbt.Torrent) []ManualMatchProposal {
	if requestedIdx := slices.IndexFunc(proposals, func(p ManualMatchProposal) bool {
		return requestedTorrent != nil && p.Hash == requestedTorrent.Hash
	}); requestedIdx >= proposalLimit {
		return append(proposals[:proposalLimit], proposals[requestedIdx])
	}
	if len(proposals) > proposalLimit {
		return proposals[:proposalLimit]
	}
	return proposals
}

func (s *Service) manualDefaultTags(ctx context.Context) ([]string, string) {
	defaultTags := []string{"cross-seed"}
	pinnedCategory := ""
	if settings, err := s.GetAutomationSettings(ctx); err == nil && settings != nil {
		for _, tag := range settings.SeededSearchTags {
			if !slices.Contains(defaultTags, tag) {
				defaultTags = append(defaultTags, tag)
			}
		}
		if settings.UseCustomCategory && settings.CustomCategory != "" {
			pinnedCategory = settings.CustomCategory
		}
	} else if err != nil {
		log.Debug().Err(err).Msg("[CROSSSEED] Manual match proposals: failed to load automation settings for default tags")
	}
	return defaultTags, pinnedCategory
}

func overlapBytesBySize(sourceSizes map[int64]int, candidateFiles qbt.TorrentFiles) int64 {
	if len(candidateFiles) == 0 {
		return 0
	}
	remaining := make(map[int64]int, len(sourceSizes))
	maps.Copy(remaining, sourceSizes)
	var overlap int64
	for _, f := range candidateFiles {
		if remaining[f.Size] > 0 {
			remaining[f.Size]--
			overlap += f.Size
		}
	}
	return overlap
}

const linkPreviewPlans = 4

func (s *placement) previewLinkSavePaths(
	ctx context.Context,
	instance *models.Instance,
	meta TorrentMetadata,
	trackerDomain string,
	proposals []ManualMatchProposal,
	linkTargets map[string]*qbt.Torrent,
	filesByHash map[string]qbt.TorrentFiles,
) {
	direct, err := s.getBackendForInstance(ctx, instance.ID, models.CapabilityWrite)
	if err != nil {
		return
	}
	backend := newCachedFilesystemChecks(direct)
	route, _, _ := s.savedRouteOf(ctx, instance.ID)
	incoming := singleAddTorrent{hash: cmp.Or(meta.HashV1, meta.HashV2).String(), name: meta.Name, files: meta.Files, trackerDomain: trackerDomain}
	var g errgroup.Group
	g.SetLimit(linkPreviewPlans)
	for i := range proposals {
		target, ok := linkTargets[proposals[i].Hash]
		if !ok {
			continue
		}
		g.Go(func() error {
			if path, ok := s.linkSavePathPreview(ctx, backend, instance, route, incoming, target, filesByHash[target.Hash]); ok {
				proposals[i].EffectiveSavePath = path
			}
			return nil
		})
	}
	_ = g.Wait()
}

type cachedFilesystemChecks struct {
	fsops.Backend
	mu    sync.Mutex
	same  map[[2]string]bool
	stats map[string]statAnswer
}

type statAnswer struct {
	info *fsops.LstatInfo
	err  error
}

func newCachedFilesystemChecks(backend fsops.Backend) *cachedFilesystemChecks {
	return &cachedFilesystemChecks{
		Backend: backend,
		same:    make(map[[2]string]bool),
		stats:   make(map[string]statAnswer),
	}
}

func (c *cachedFilesystemChecks) SameFilesystem(ctx context.Context, sourceFile, dir string) (bool, error) {
	key := [2]string{c.Paths().Dir(sourceFile), dir}
	c.mu.Lock()
	same, ok := c.same[key]
	missing := c.stats[dir]
	c.mu.Unlock()
	if ok {
		return same, nil
	}
	if errors.Is(missing.err, fs.ErrNotExist) {
		return false, missing.err
	}
	same, err := c.Backend.SameFilesystem(ctx, sourceFile, dir)
	if err == nil {
		c.mu.Lock()
		c.same[key] = same
		c.mu.Unlock()
	}
	return same, err
}

func (c *cachedFilesystemChecks) Stat(ctx context.Context, path string) (*fsops.LstatInfo, error) {
	c.mu.Lock()
	answer, ok := c.stats[path]
	c.mu.Unlock()
	if ok {
		return answer.info, answer.err
	}
	info, err := c.Backend.Stat(ctx, path)
	if !errors.Is(err, fsops.ErrConnectionLost) {
		c.mu.Lock()
		c.stats[path] = statAnswer{info, err}
		c.mu.Unlock()
	}
	return info, err
}

func (s *placement) linkSavePathPreview(
	ctx context.Context,
	backend fsops.Backend,
	instance *models.Instance,
	route *candidateRoute,
	incoming singleAddTorrent,
	target *qbt.Torrent,
	targetFiles qbt.TorrentFiles,
) (string, bool) {
	candidate := CrossSeedCandidate{InstanceID: instance.ID, InstanceName: instance.Name, route: route}
	plan, err := s.planSingleAddTree(ctx, backend, instance, candidate, incoming,
		selectExistingSourceFiles(incoming.files, targetFiles), targetFiles, target.SavePath)
	if err != nil {
		return "", false
	}
	if route != nil {
		if mapped, ok := crossseedroute.ToCrossSeed(backend.Paths(), route.rows, plan.BaseDir, plan.SavePath); ok {
			return mapped, true
		}
	}
	return plan.SavePath, true
}
