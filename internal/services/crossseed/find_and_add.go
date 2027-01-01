// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"sort"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/go-torrent/metainfo"
	"github.com/autobrr/rls"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/pkg/infohash"
)

type boundAnnouncementMatch struct {
	instanceID   int
	instanceName string
	torrent      *qbt.Torrent
	decision     searchDecisionProvenance
}

func (s *Service) invokeBoundAnnouncementMatches(ctx context.Context, matches []boundAnnouncementMatch, requestBuilder func(boundAnnouncementMatch) *CrossSeedRequest) (*CrossSeedResponse, error) {
	merged := &CrossSeedResponse{}
	var remainingErrors []error

	for start := 0; start < len(matches); {
		match := matches[start]
		end := start + 1
		for end < len(matches) && matches[end].instanceID == match.instanceID {
			end++
		}

		var (
			finalResponse *CrossSeedResponse
			attemptErrors []error
			terminal      bool
		)
		for _, source := range matches[start:end] {
			req := requestBuilder(source)

			response, err := s.injection.inject(ctx, req)
			if err != nil {
				attemptErrors = append(attemptErrors, fmt.Errorf("instance %d source %s: %w", source.instanceID, source.torrent.Hash, err))
				continue
			}
			if response == nil {
				attemptErrors = append(attemptErrors, fmt.Errorf("instance %d source %s: cross-seed returned no response", source.instanceID, source.torrent.Hash))
				continue
			}

			finalResponse = response
			if boundAnnouncementResponseTerminal(response) {
				terminal = true
				break
			}
		}

		if finalResponse != nil && (terminal || len(attemptErrors) == 0) {
			mergeCrossSeedResponses(merged, finalResponse)
			if terminal && len(attemptErrors) > 0 {
				log.Warn().Err(errors.Join(attemptErrors...)).Int("instanceID", match.instanceID).Str("instanceName", match.instanceName).Msg("Earlier bound source attempts failed before a terminal result")
			}
		} else {
			instanceErr := errors.Join(attemptErrors...)
			if instanceErr == nil {
				instanceErr = fmt.Errorf("instance %d had no bound source response", match.instanceID)
			}
			merged.Results = append(merged.Results, InstanceCrossSeedResult{
				InstanceID:   match.instanceID,
				InstanceName: match.instanceName,
				Status:       runresult.Error,
				Message:      instanceErr.Error(),
			})
			remainingErrors = append(remainingErrors, instanceErr)
		}

		start = end
	}

	return merged, errors.Join(remainingErrors...)
}

func boundAnnouncementResponseTerminal(response *CrossSeedResponse) bool {
	if response.Success {
		return true
	}
	for _, result := range response.Results {
		if class := result.class(); class == ClassAdded || class == ClassExists || class == ClassStranded {
			return true
		}
	}
	return false
}

func mergeCrossSeedResponses(destination, source *CrossSeedResponse) {
	destination.Success = destination.Success || source.Success
	destination.titleRescueUsed = destination.titleRescueUsed || source.titleRescueUsed
	destination.seasonPackTried = destination.seasonPackTried || source.seasonPackTried
	if destination.seasonPackSkip == "" {
		destination.seasonPackSkip, destination.seasonPackSkipReason = source.seasonPackSkip, source.seasonPackSkipReason
	}
	destination.seasonPackHeldForGood = destination.seasonPackHeldForGood || source.seasonPackHeldForGood
	if destination.TorrentInfo == nil && source.TorrentInfo != nil {
		destination.TorrentInfo = source.TorrentInfo
	}
	destination.Results = append(destination.Results, source.Results...)
}

func sortBoundAnnouncementMatches(matches []boundAnnouncementMatch) {
	sort.Slice(matches, func(i, j int) bool {
		if matches[i].instanceID != matches[j].instanceID {
			return matches[i].instanceID < matches[j].instanceID
		}
		if iPriority, jPriority := searchCandidateClassPriority(matches[i].decision.Class), searchCandidateClassPriority(matches[j].decision.Class); iPriority != jPriority {
			return iPriority > jPriority
		}
		if iHash, jHash := matches[i].torrent.Hash, matches[j].torrent.Hash; iHash != jHash {
			return iHash < jHash
		}
		return matches[i].torrent.Name < matches[j].torrent.Name
	})
}

func (s *Service) CrossSeed(ctx context.Context, req *CrossSeedRequest) (*CrossSeedResponse, error) {
	return s.injection.inject(ctx, req)
}

func (s *Service) downloadTorrent(ctx context.Context, req jackett.TorrentDownloadRequest, gazelleCooldownWait time.Duration) ([]byte, error) {
	if gazellemusic.IsDownloadURL(req.DownloadURL) {
		host, torrentID, ok := gazellemusic.ParseDownloadURL(req.DownloadURL)
		if !ok {
			return nil, fmt.Errorf("invalid gazelle download url: %s", req.DownloadURL)
		}

		clients, err := s.buildGazelleClientSet(ctx, nil)
		if err != nil {
			return nil, err
		}
		client := (*gazellemusic.Client)(nil)
		if clients != nil {
			client = clients.byHost[normalizeLowerTrim(host)]
		}
		if client == nil {
			return nil, fmt.Errorf("gazelle API key not configured for %s", host)
		}
		return client.DownloadTorrent(ctx, torrentID, gazelleCooldownWait)
	}

	return s.jackettService.DownloadTorrent(ctx, req)
}

func filterRecheckBlockedSource(candidate CrossSeedCandidate, req *CrossSeedRequest) (CrossSeedCandidate, bool) {
	if req == nil || req.SearchDecision.catalog() || !req.SkipRecheck || candidate.InstanceID != req.SearchDecision.SourceInstanceID ||
		!req.SearchDecision.Relaxed.needsVerification() && !req.SearchDecision.FixTag {
		return candidate, false
	}
	boundHash := req.SearchDecision.SourceHash
	if boundHash.IsZero() {
		return candidate, false
	}

	filtered := candidate
	filtered.Torrents = slices.DeleteFunc(slices.Clone(candidate.Torrents), func(torrent *qbt.Torrent) bool {
		return boundHash.Is(torrent.Hash)
	})
	return filtered, len(filtered.Torrents) != len(candidate.Torrents)
}

type addAttempt struct {
	s             *singleAdd
	candidate     CrossSeedCandidate
	torrentBytes  []byte
	torrentHash   infohash.Hash
	torrentHashV2 infohash.Hash
	torrentName   string
	req           *CrossSeedRequest
	sourceRelease *rls.Release
	sourceFiles   qbt.TorrentFiles
	torrentInfo   *metainfo.Info

	result InstanceCrossSeedResult
	check  PreAddCheck
	facts  AddFacts
	plan   *crossSeedAddPlan
	props  *qbt.TorrentProperties

	useReflinkMode     bool
	useHardlinkMode    bool
	fileSizeMismatches []contentFileSizeMismatch
	pieceSafety        PieceBoundarySafetyResult
	sourceRoot         string
	candidateRoot      string
	rootlessContentDir string

	baseCategory                string
	crossCategory               string
	categorySavePath            string
	actualCategorySavePath      string
	crossCategoryActualSavePath string
	categoryCreationFailed      bool

	placement AddPlacement
}

func (s *singleAdd) process(
	ctx context.Context,
	candidate CrossSeedCandidate,
	torrentBytes []byte,
	torrentHash infohash.Hash,
	torrentHashV2 infohash.Hash,
	torrentName string,
	req *CrossSeedRequest,
	sourceRelease *rls.Release,
	sourceFiles qbt.TorrentFiles,
	torrentInfo *metainfo.Info,
	addedTo map[int]struct{},
) InstanceCrossSeedResult {
	route, routeErr := s.placement.routeOf(ctx, candidate.InstanceID, req.linkedReads)
	candidate.route = route
	result := candidate.newResult(runresult.Error, "")
	if routeErr != nil {
		result.Status, result.Message = routeFailure(routeErr)
		return result
	}

	receiverID, receiverName := candidate.receiver()
	if _, added := addedTo[receiverID]; added {
		result.Status = runresult.Exists
		result.Message = "Torrent already added to " + receiverName + " in this run"
		return result
	}
	check, refusal := s.adder.Check(ctx, receiverID, AddFacts{LinkedReads: req.linkedReads}, torrentHash, torrentHashV2)
	if refusal != nil {
		candidate.refuse(&result, *refusal)
		return result
	}

	a := &addAttempt{
		result:        result,
		check:         check,
		s:             s,
		candidate:     candidate,
		torrentBytes:  torrentBytes,
		torrentHash:   torrentHash,
		torrentHashV2: torrentHashV2,
		torrentName:   torrentName,
		req:           req,
		sourceRelease: sourceRelease,
		sourceFiles:   sourceFiles,
		torrentInfo:   torrentInfo,
	}
	if !a.checkRequest() || !a.choosePlan(ctx) || !a.loadProperties(ctx) {
		return a.result
	}
	a.compareFiles()
	if !a.chooseLinkMode(ctx) || !a.checkSafety() {
		return a.result
	}
	a.detectRoots()
	a.resolveCategory(ctx)
	if a.tryLinkModes(ctx) || !a.checkRegularAdd(ctx) || !a.place(ctx) {
		return a.result
	}
	a.add(ctx)
	return a.result
}

func (a *addAttempt) refused(facts AddFacts) bool {
	v := facts.Verdict()
	if v.Refused {
		a.result.Status = v.Status
		a.result.Message = v.Message
	}
	return v.Refused
}

func (a *addAttempt) checkRequest() bool {
	a.facts = AddFacts{
		SizeOnlyAlbum:          isSizeOnlyGazelleAlbum(a.req),
		SkipRecheck:            a.req.SkipRecheck,
		SkipAutoResume:         a.req.SkipAutoResume,
		StartRunning:           a.req.StartPaused != nil && !*a.req.StartPaused,
		SkipPieceBoundaryCheck: a.req.SkipPieceBoundarySafetyCheck,
	}
	if a.candidate.titleRescue {
		a.facts.Verify = VerifyTitleRescue
		return !a.refused(a.facts)
	}
	return true
}

func (a *addAttempt) verifyReasonFor(plan *crossSeedAddPlan) VerifyReason {
	crossesFixTag := a.s.matcher().crossesFixTag(a.candidate, a.req, fixTagSides{
		local:         &plan.torrent,
		localFiles:    plan.files,
		incoming:      a.sourceRelease,
		incomingName:  a.torrentName,
		incomingFiles: a.sourceFiles,
	})
	return verifyReason(a.candidate, plan.torrent.Hash, a.req, crossesFixTag)
}

func (a *addAttempt) choosePlan(ctx context.Context) bool {
	s, candidate := a.s, a.candidate
	var candidateRead qbittorrent.FileListRead
	if a.req.SearchDecision.catalog() {
		candidateRead.Freshness = qbittorrent.FilesFresh()
	}
	candidateFilesByHash := batchLoadCandidateFiles(ctx, s.syncManager, candidate.InstanceID, candidate.Torrents, candidateRead)
	tolerancePercent := defaultSizeMismatchTolerancePercent
	planCandidate, verificationSourceExcluded := filterRecheckBlockedSource(candidate, a.req)
	addPlan, rejectReason := s.selectBestCandidateAddPlan(ctx, planCandidate, a.sourceRelease, a.sourceFiles, candidateFilesByHash, tolerancePercent, a.req)
	if addPlan == nil && verificationSourceExcluded {
		blockedPlan, blockedReason := s.selectBestCandidateAddPlan(ctx, candidate, a.sourceRelease, a.sourceFiles, candidateFilesByHash, tolerancePercent, a.req)
		if blockedPlan != nil {
			blockedFacts := a.facts
			blockedFacts.Verify = a.verifyReasonFor(blockedPlan)
			if a.refused(blockedFacts) {
				return false
			}
		}
		rejectReason = cmp.Or(rejectReason, blockedReason)
	}
	if addPlan == nil {
		a.result.Status = runresult.NoMatch
		a.result.Message = rejectReason

		log.Debug().
			Int("instanceID", candidate.InstanceID).
			Str("instanceName", candidate.InstanceName).
			Stringer("torrentHash", a.torrentHash).
			Str("reason", rejectReason).
			Msg("Cross-seed apply skipped: no best candidate match after file-level validation")

		return false
	}
	a.plan = addPlan
	a.candidate.filePairs = addPlan.filePairs
	a.facts.MappedFiles = len(addPlan.filePairs) > 0
	a.facts.Verify = a.verifyReasonFor(addPlan)
	a.facts.ExactMatch = addPlan.matchType == "exact"
	a.facts.UnvalidatedManual = addPlan.matchType == manualMatchType
	return !a.refused(a.facts)
}

func (a *addAttempt) loadProperties(ctx context.Context) bool {
	props, err := a.s.syncManager.GetTorrentProperties(ctx, a.candidate.InstanceID, a.plan.torrent.Hash)
	if err != nil {
		a.result.Message = fmt.Sprintf("Failed to get torrent properties: %v", err)
		return false
	}
	a.props = props
	return true
}

func (a *addAttempt) compareFiles() {
	addPolicy := PolicyForSourceFiles(a.sourceFiles)
	a.facts.DiscMarker = addPolicy.DiscMarker

	if addPolicy.DiscLayout {
		log.Info().
			Int("instanceID", a.candidate.InstanceID).
			Str("instanceName", a.candidate.InstanceName).
			Stringer("torrentHash", a.torrentHash).
			Str("discMarker", addPolicy.DiscMarker).
			Msg("[CROSSSEED] Disc layout detected - torrent will be added paused and only resumed after full recheck")
	}

	a.facts.Align = !a.facts.UnvalidatedManual && needsRenameAlignment(a.torrentName, a.plan.torrent.Name, a.sourceFiles, a.plan.files)
	if a.facts.MappedFiles {
		a.facts.Align = slices.ContainsFunc(a.plan.filePairs, func(pair catalogFilePair) bool {
			return pair.sourcePath != pair.candidatePath
		})
	}
	a.facts.PendingFiles = hasExtraSourceFiles(a.sourceFiles, a.plan.files)
	if a.facts.MappedFiles {
		a.facts.PendingFiles = len(a.plan.filePairs) < len(a.sourceFiles)
	}
	a.facts.RenameOnly = a.facts.Align && !a.facts.PendingFiles &&
		shouldAlignFilesWithCandidate(a.sourceRelease, a.plan.candidateRelease)
}

func (a *addAttempt) chooseLinkMode(ctx context.Context) bool {
	var instance *models.Instance
	var instanceErr error
	if a.candidate.route != nil {
		if a.facts.UnvalidatedManual {
			a.result.Message = "A routed cross-seed needs hardlink or reflink mode, and an unvalidated Manual match cannot use it"
			return false
		}
		if status, message, refused := a.s.placement.loadSource(ctx, a.candidate.route, a.candidate.InstanceID); refused {
			a.result = a.candidate.newResult(status, message)
			return false
		}
		instance = a.candidate.route.source
	} else {
		instance, instanceErr = a.s.instanceStore.Get(ctx, a.candidate.InstanceID)
	}
	if instanceErr == nil && instance != nil && !a.facts.UnvalidatedManual {
		a.useReflinkMode = instance.UseReflinks
		a.useHardlinkMode = instance.UseHardlinks && !instance.UseReflinks
	}
	a.facts.ReflinkAdd = a.useReflinkMode
	return true
}

func (a *addAttempt) checkSafety() bool {
	a.facts.SizeMismatch, a.fileSizeMismatches = hasContentFileSizeMismatch(a.sourceFiles, a.plan.files, a.s.stringNormalizer)
	if a.facts.MappedFiles {
		a.facts.SizeMismatch = false
		a.fileSizeMismatches = nil
	}
	if a.facts.PendingFiles && a.torrentInfo != nil {
		a.facts.UnsafePieces, a.pieceSafety = hasUnsafeUnmaterializedPieces(a.torrentInfo, a.sourceFiles, a.plan.files, a.plan.filePairs)
	}

	if a.refused(a.facts) {
		if a.result.Status == runresult.SkippedRecheck {
			log.Info().
				Int("instanceID", a.candidate.InstanceID).
				Stringer("torrentHash", a.torrentHash).
				Str("discMarker", a.facts.DiscMarker).
				Bool("requiresAlignment", a.facts.Align).
				Bool("hasExtraFiles", a.facts.PendingFiles).
				Msg("Cross-seed skipped because recheck is required and skip recheck is enabled")
		}
		a.logSafetyRefusal()
		return false
	}
	if !a.useReflinkMode {
		a.logPieceBoundaryCheckOff()
	}
	return true
}

func (a *addAttempt) logSafetyRefusal() {
	switch a.result.Status {
	case runresult.Rejected:
		log.WithLevel(a.s.sizeMismatchLogLevel(a.torrentHash.String(), a.plan.torrent.Hash)).
			Int("instanceID", a.candidate.InstanceID).
			Str("instanceName", a.candidate.InstanceName).
			Stringer("torrentHash", a.torrentHash).
			Str("matchedHash", a.plan.torrent.Hash).
			Str("matchType", a.plan.matchType).
			Strs("mismatchedFiles", contentFileSizeMismatchSourceFiles(a.fileSizeMismatches)).
			Interface("fileSizeMismatches", a.fileSizeMismatches).
			Msg("Cross-seed rejected: content file size mismatch - refusing to proceed to avoid potential data corruption")
	case runresult.UnsafePieces:
		log.Warn().
			Int("instanceID", a.candidate.InstanceID).
			Stringer("torrentHash", a.torrentHash).
			Str("matchedHash", a.plan.torrent.Hash).
			Str("matchType", a.plan.matchType).
			Int("violationCount", len(a.pieceSafety.UnsafeBoundaries)).
			Int64("pieceLength", a.torrentInfo.PieceLength).
			Msg("[CROSSSEED] Skipped: piece boundary violation - extra files share pieces with content files")

		if len(a.pieceSafety.UnsafeBoundaries) > 0 {
			v := a.pieceSafety.UnsafeBoundaries[0]
			log.Debug().
				Int64("boundaryOffset", v.Offset).
				Int("pieceIndex", v.PieceIndex).
				Str("contentFile", v.ContentFile).
				Str("ignoredFile", v.IgnoredFile).
				Msg("[CROSSSEED] First piece boundary violation detail")
		}
	}
}

func (a *addAttempt) logPieceBoundaryCheckOff() {
	if a.facts.PendingFiles && a.torrentInfo != nil && a.req.SkipPieceBoundarySafetyCheck {
		log.Debug().
			Int("instanceID", a.candidate.InstanceID).
			Stringer("torrentHash", a.torrentHash).
			Msg("[CROSSSEED] Piece boundary safety check skipped by user setting")
	}
}

func (a *addAttempt) detectRoots() {
	candidateFiles := a.plan.files
	a.sourceRoot = detectCommonRoot(a.sourceFiles)
	a.candidateRoot = detectCommonRoot(candidateFiles)

	sourceFirstFile := ""
	if len(a.sourceFiles) > 0 {
		sourceFirstFile = a.sourceFiles[0].Name
	}
	candidateFirstFile := ""
	if len(candidateFiles) > 0 {
		candidateFirstFile = candidateFiles[0].Name
	}
	log.Debug().
		Str("sourceRoot", a.sourceRoot).
		Str("candidateRoot", a.candidateRoot).
		Int("sourceFileCount", len(a.sourceFiles)).
		Int("candidateFileCount", len(candidateFiles)).
		Str("sourceFirstFile", sourceFirstFile).
		Str("candidateFirstFile", candidateFirstFile).
		Msg("[CROSSSEED] Detected folder structure for layout decision")

	a.rootlessContentDir = rootlessDestDir(&a.plan.torrent, candidateFiles, a.plan.isEpisodeInPack)
	if a.facts.MappedFiles {
		a.rootlessContentDir = ""
	}
}

func (a *addAttempt) resolveCategory(ctx context.Context) {
	a.baseCategory, a.crossCategory = a.s.placement.determineCrossSeedCategory(ctx, a.req, &a.plan.torrent, nil)
	if a.crossCategory == "" {
		return
	}
	a.actualCategorySavePath = a.s.placement.baseCategorySavePath(ctx, a.candidate.InstanceID, a.baseCategory)
	a.categorySavePath = a.actualCategorySavePath
	if a.categorySavePath == "" {
		a.categorySavePath = a.props.SavePath
	}
	if a.useReflinkMode || a.useHardlinkMode {
		return
	}

	actualPath, err := a.s.placement.ensureCrossCategory(ctx, a.candidate.InstanceID, a.crossCategory, a.categorySavePath, true)
	if err != nil {
		log.Warn().Err(err).
			Str("category", a.crossCategory).
			Str("savePath", a.categorySavePath).
			Msg("[CROSSSEED] Failed to ensure category exists, continuing without category")
		a.crossCategory = ""
		a.categoryCreationFailed = true
		return
	}
	a.crossCategoryActualSavePath = actualPath
}

func (a *addAttempt) tryLinkModes(ctx context.Context) bool {
	if a.useReflinkMode {
		rlResult := a.s.processReflinkMode(
			ctx, a.check, a.candidate, a.torrentBytes, a.torrentHash.String(), a.torrentName, a.req,
			&a.plan.torrent, a.plan.matchType, a.sourceFiles, a.plan.files, a.props,
			a.baseCategory, a.crossCategory,
		)
		if a.finishedBy(rlResult) {
			return true
		}
		a.facts.ReflinkAdd = false
		a.logPieceBoundaryCheckOff()
	}

	if a.useHardlinkMode {
		hlResult := a.s.processHardlinkMode(
			ctx, a.check, a.candidate, a.torrentBytes, a.torrentHash.String(), a.torrentName, a.req,
			&a.plan.torrent, a.plan.matchType, a.sourceFiles, a.plan.files, a.props,
			a.baseCategory, a.crossCategory,
		)
		return a.finishedBy(hlResult)
	}
	return false
}

func (a *addAttempt) finishedBy(link linkModeResult) bool {
	if link.Used {
		a.result = link.Result
		return true
	}
	a.facts.LinkFallbackRecheck = a.facts.LinkFallbackRecheck || link.RequiresFullRecheck
	a.facts.LinkFallback = a.facts.LinkFallback || link.FallbackToRegular
	return false
}

func (a *addAttempt) checkRegularAdd(ctx context.Context) bool {
	if a.candidate.route != nil {
		a.result.Message = "A routed cross-seed never falls back to a regular add"
		return false
	}

	if a.crossCategory != "" && (a.useReflinkMode || a.useHardlinkMode) {
		log.Debug().
			Str("category", a.crossCategory).
			Msg("[CROSSSEED] Link-mode fallback to regular: skipping category to avoid inheriting link-mode save_path")
		a.crossCategory = ""
		a.categoryCreationFailed = true
	}

	if a.facts.LinkFallback && a.torrentInfo != nil {
		a.facts.UnsafeFallbackPieces, a.pieceSafety = hasUnsafeUnmaterializedPieces(a.torrentInfo, a.sourceFiles, a.plan.files, a.plan.filePairs)
	} else if a.facts.LinkFallback && !a.facts.exactInPlace() {
		log.Debug().
			Int("instanceID", a.candidate.InstanceID).
			Stringer("torrentHash", a.torrentHash).
			Str("matchType", a.plan.matchType).
			Msg("[CROSSSEED] Link-mode fallback piece boundary check skipped because torrent metadata is unavailable")
	}

	a.facts.FolderToRootless = a.sourceRoot != "" && a.candidateRoot == "" && a.facts.PendingFiles
	if a.facts.MappedFiles && a.facts.PendingFiles {
		a.checkPendingFiles(ctx)
	}

	if a.refused(a.facts) {
		a.logRegularAddRefusal()
		return false
	}
	return true
}

func (a *addAttempt) checkPendingFiles(ctx context.Context) {
	a.facts.LinkedPaths = catalogPairedLinkedPaths(a.plan.filePairs)
	collision, err := a.s.checkPendingCatalogCollision(ctx, a.candidate.InstanceID, a.plan.torrent.Hash, cmp.Or(a.plan.savePathOverride, a.props.SavePath, a.categorySavePath), a.plan)
	if err != nil {
		log.Warn().Err(err).Int("instanceID", a.candidate.InstanceID).Stringer("torrentHash", a.torrentHash).
			Msg("[CROSSSEED] Could not verify pending file collisions")
	}
	a.facts.PendingFileCollision = collision || err != nil
}

func (a *addAttempt) logRegularAddRefusal() {
	switch a.result.Status {
	case runresult.SkippedRecheck:
		log.Info().
			Int("instanceID", a.candidate.InstanceID).
			Stringer("torrentHash", a.torrentHash).
			Msg("[CROSSSEED] Link-mode filesystem fallback requires recheck and skip recheck is enabled")
	case runresult.RequiresLinkMode:
		msg := "[CROSSSEED] Skipped folder->rootless regular add: NoSubfolder would scatter extra files in base directory. Enable hardlink or reflink mode."
		if a.facts.PendingFileCollision {
			msg = "[CROSSSEED] Skipped regular add: a pending file collides with an existing file or cannot be verified safely. Enable hardlink or reflink mode."
		}
		log.Warn().
			Int("instanceID", a.candidate.InstanceID).
			Stringer("torrentHash", a.torrentHash).
			Str("matchedHash", a.plan.torrent.Hash).
			Str("matchType", a.plan.matchType).
			Str("sourceRoot", a.sourceRoot).
			Str("candidateRoot", a.candidateRoot).
			Bool("hasExtraFiles", a.facts.PendingFiles).
			Bool("pendingFileCollision", a.facts.PendingFileCollision).
			Msg(msg)
	default:
		a.logSafetyRefusal()
	}
}

func (a *addAttempt) place(ctx context.Context) bool {
	matchedTorrent := &a.plan.torrent
	a.placement = AddPlacement{
		Category:      a.crossCategory,
		Tags:          buildCrossSeedTags(a.req.Tags, matchedTorrent.Tags, a.req.InheritSourceTags),
		ContentLayout: a.plan.contentLayout,
	}
	a.logLayoutMismatch()

	var useCategoryFromIndexer, useCustomCategory bool
	if settings, err := a.s.GetAutomationSettings(ctx); err == nil && settings != nil {
		useCategoryFromIndexer = settings.UseCategoryFromIndexer
		useCustomCategory = settings.UseCustomCategory
	}

	if !a.plan.isEpisodeInPack {
		a.placeWithMatch(useCategoryFromIndexer, useCustomCategory)
		return a.checkSavePath()
	}
	if matchedTorrent.ContentPath == "" {
		a.result.Status = runresult.InvalidContentPath
		a.result.Message = fmt.Sprintf("Episode-in-pack match but matched torrent has no ContentPath (matchedHash=%s). This may indicate the matched torrent is incomplete or was added without proper metadata.", matchedTorrent.Hash)
		log.Error().
			Int("instanceID", a.candidate.InstanceID).
			Stringer("torrentHash", a.torrentHash).
			Str("matchedHash", matchedTorrent.Hash).
			Str("matchedName", matchedTorrent.Name).
			Bool("isEpisodeInPack", a.plan.isEpisodeInPack).
			Msg("[CROSSSEED] Episode-in-pack match but matched torrent has no ContentPath - refusing to add")
		return false
	}
	a.placement.SavePath = matchedTorrent.ContentPath
	return true
}

func (a *addAttempt) logLayoutMismatch() {
	switch a.plan.contentLayout {
	case "Subfolder":
		log.Debug().
			Str("sourceRoot", a.sourceRoot).
			Str("candidateRoot", a.candidateRoot).
			Bool("isEpisodeInPack", a.plan.isEpisodeInPack).
			Str("contentLayout", a.plan.contentLayout).
			Msg("[CROSSSEED] Layout mismatch: bare file source, folder candidate - wrapping in subfolder")
	case "NoSubfolder":
		log.Debug().
			Str("sourceRoot", a.sourceRoot).
			Str("candidateRoot", a.candidateRoot).
			Str("contentLayout", a.plan.contentLayout).
			Msg("[CROSSSEED] Layout mismatch: folder source, bare file candidate - stripping folder")
	}
}

func (a *addAttempt) placeWithMatch(useCategoryFromIndexer, useCustomCategory bool) {
	rootlessContentDir := a.rootlessContentDir
	savePath := cmp.Or(a.props.SavePath, a.categorySavePath)
	forceManualSavePath := false
	switch {
	case a.plan.savePathOverride != "":
		savePath = a.plan.savePathOverride
		forceManualSavePath = true
	case rootlessContentDir != "":
		normalizedSavePath := normalizePath(savePath)
		normalizedRootlessDir := normalizePath(rootlessContentDir)
		if normalizedRootlessDir != "" && normalizedRootlessDir != normalizedSavePath {
			savePath = rootlessContentDir
			forceManualSavePath = true
		}
	}

	tmmDecision := shouldEnableAutoTMM(a.crossCategory, a.plan.torrent.AutoManaged, useCategoryFromIndexer, useCustomCategory, a.actualCategorySavePath, a.props.SavePath)
	if forceManualSavePath {
		tmmDecision.Enabled = false
	}

	if tmmDecision.Enabled && a.crossCategory != "" && a.crossCategoryDiverges(savePath) {
		tmmDecision.Enabled = false
		log.Debug().
			Int("instanceID", a.candidate.InstanceID).
			Str("crossCategory", a.crossCategory).
			Str("crossCategorySavePath", a.crossCategoryActualSavePath).
			Str("matchedSavePath", savePath).
			Msg("[CROSSSEED] Cross category save path diverges from matched torrent; pinning explicit savepath instead of autoTMM")
	}

	log.Debug().
		Bool("enabled", tmmDecision.Enabled).
		Str("crossCategory", tmmDecision.CrossCategory).
		Bool("matchedAutoManaged", tmmDecision.MatchedAutoManaged).
		Bool("useIndexerCategory", tmmDecision.UseIndexerCategory).
		Bool("useCustomCategory", tmmDecision.UseCustomCategory).
		Str("categorySavePath", tmmDecision.CategorySavePath).
		Str("matchedSavePath", tmmDecision.MatchedSavePath).
		Bool("pathsMatch", tmmDecision.PathsMatch).
		Bool("forceManualSavePath", forceManualSavePath).
		Str("rootlessContentDir", rootlessContentDir).
		Msg("[CROSSSEED] autoTMM decision factors")

	if tmmDecision.Enabled {
		a.placement.AutoTMM = true
	} else {
		a.placement.SavePath = savePath
	}
}

func (a *addAttempt) crossCategoryDiverges(savePath string) bool {
	return a.crossCategoryActualSavePath == "" ||
		normalizePathForComparison(a.crossCategoryActualSavePath) != normalizePathForComparison(savePath)
}

func (a *addAttempt) checkSavePath() bool {
	if a.placement.AutoTMM || a.placement.SavePath != "" {
		return true
	}
	a.result.Status = runresult.NoSavePath
	a.result.Message = fmt.Sprintf("No valid save path available. Ensure the matched torrent has a SavePath or the category has an explicit SavePath configured. (matchedSavePath=%q, categorySavePath=%q)", a.props.SavePath, a.categorySavePath)
	log.Warn().
		Int("instanceID", a.candidate.InstanceID).
		Str("torrentName", a.torrentName).
		Stringer("torrentHash", a.torrentHash).
		Str("matchedName", a.plan.torrent.Name).
		Str("matchedHash", a.plan.torrent.Hash).
		Str("propsSavePath", a.props.SavePath).
		Str("categorySavePath", a.categorySavePath).
		Str("crossCategory", a.crossCategory).
		Bool("isEpisodeInPack", a.plan.isEpisodeInPack).
		Msg("[CROSSSEED] No valid save path available, refusing to add torrent")
	return false
}

func (a *addAttempt) add(ctx context.Context) {
	matchedTorrent := &a.plan.torrent
	log.Debug().
		Int("instanceID", a.candidate.InstanceID).
		Str("torrentName", a.torrentName).
		Str("baseCategory", a.baseCategory).
		Str("crossCategory", a.crossCategory).
		Str("savePath", a.placement.SavePath).
		Bool("autoTMM", a.placement.AutoTMM).
		Str("matchedTorrent", matchedTorrent.Name).
		Bool("isEpisodeInPack", a.plan.isEpisodeInPack).
		Bool("hasValidSavePath", true).
		Bool("categoryCreationFailed", a.categoryCreationFailed).
		Msg("[CROSSSEED] Adding cross-seed torrent")

	var afterAdd func(context.Context, []string) (string, bool)
	if !a.facts.UnvalidatedManual {
		s, instanceID, plan := a.s, a.candidate.InstanceID, a.plan
		hash, hashV2, name := a.torrentHash, a.torrentHashV2, a.torrentName
		afterAdd = func(ctx context.Context, _ []string) (string, bool) {
			ok, activeHash := s.alignCrossSeed(ctx, instanceID, hash, hashV2, name, plan)
			return activeHash, ok
		}
	}
	if a.s.sourceGate().scheduledForDelete(a.candidate.InstanceID, matchedTorrent) {
		a.result.Status, a.result.Message = runresult.SourceRefused, ErrSourceScheduledDelete.Error()
		return
	}
	added := a.s.adder.Add(ctx, AddRequest{
		Check:     a.check,
		Torrent:   a.torrentBytes,
		Facts:     a.facts,
		Placement: a.placement,
		AfterAdd:  afterAdd,
	})
	if added.Outcome == AddRefused {
		a.candidate.refuse(&a.result, added)
		return
	}
	a.report(added)
}

func (a *addAttempt) report(added AddResult) {
	matchedTorrent := &a.plan.torrent
	if a.categoryCreationFailed {
		a.result.Message = fmt.Sprintf("Added torrent paused WITHOUT category isolation (match: %s)", a.plan.matchType)
	} else {
		a.result.Message = fmt.Sprintf("Added torrent paused (match: %s, category: %s)", a.plan.matchType, a.crossCategory)
	}
	a.result.Message += added.Message
	a.result.MatchedTorrent = &MatchedTorrent{
		Hash:     matchedTorrent.Hash,
		Name:     matchedTorrent.Name,
		Progress: matchedTorrent.Progress,
		Size:     matchedTorrent.Size,
	}

	if added.Outcome == AddLeftPaused {
		a.reportLeftPaused(added.PauseErr)
		return
	}

	a.result.Success = true
	a.result.recheck = added.Settled.recheck
	a.result.Status = runresult.Added
	log.Info().
		Int("instanceID", a.candidate.InstanceID).
		Str("instanceName", a.candidate.InstanceName).
		Str("torrentName", a.torrentName).
		Stringer("torrentHash", a.torrentHash).
		Str("matchedHash", matchedTorrent.Hash).
		Str("matchType", a.plan.matchType).
		Str("baseCategory", a.baseCategory).
		Str("crossCategory", a.crossCategory).
		Bool("isEpisodeInPack", a.plan.isEpisodeInPack).
		Bool("hasExtraFiles", a.facts.PendingFiles).
		Bool("settling", added.Outcome == AddSettling).
		Msg("Successfully added cross-seed torrent")
}

func (a *addAttempt) reportLeftPaused(pauseErr error) {
	if pauseErr != nil {
		log.Warn().
			Err(pauseErr).
			Int("instanceID", a.candidate.InstanceID).
			Stringer("torrentHash", a.torrentHash).
			Msg("Failed to pause misaligned cross-seed torrent")
		a.result.Message += fmt.Sprintf(" - alignment failed and failed to pause torrent: %v", pauseErr)
		a.result.Status = runresult.PauseFailed
		return
	}
	a.result.Message += " - alignment failed, left paused"
	a.result.Status = runresult.AlignmentFailed
	log.Warn().
		Int("instanceID", a.candidate.InstanceID).
		Stringer("torrentHash", a.torrentHash).
		Msg("Cross-seed alignment failed, leaving torrent paused to prevent download")
}

func matchTypePriority(matchType string) int {
	switch matchType {
	case "exact":
		return 6
	case "partial-in-pack":
		return 5
	case "partial-contains":
		return 4
	case "size":
		return 3
	case "size-partial-in-pack":
		return 2
	case "size-partial-contains":
		return 1
	case manualMatchType:
		return 1
	default:
		return 0
	}
}

type addPlanPick struct {
	best         crossSeedAddPlan
	found        bool
	rejectReason string
}

func (p *addPlanPick) reject(reason string) {
	if len(reason) > len(p.rejectReason) {
		p.rejectReason = reason
	}
}

func (p *addPlanPick) offer(plan *crossSeedAddPlan) {
	if plan.betterThan(p.best, p.found) {
		p.best = *plan
		p.found = true
	}
}

func (s *singleAdd) selectBestCandidateAddPlan(
	ctx context.Context,
	candidate CrossSeedCandidate,
	sourceRelease *rls.Release,
	sourceFiles qbt.TorrentFiles,
	filesByHash map[string]qbt.TorrentFiles,
	tolerancePercent float64,
	req *CrossSeedRequest,
) (*crossSeedAddPlan, string) {
	if req != nil && req.SearchDecision.catalog() {
		return s.catalogAddPlan(candidate, sourceRelease, sourceFiles, filesByHash, req)
	}

	if len(filesByHash) == 0 {
		return nil, "No candidate torrents with files to match against"
	}

	var manualHash infohash.Hash
	if req != nil {
		manualHash = parseHash(req.ManualTargetHash)
	}
	var pick addPlanPick
	incompleteTorrents := 0
	for _, torrent := range candidate.Torrents {
		if torrent.Progress < 1.0 {
			incompleteTorrents++
			continue
		}

		files := filesByHash[torrent.Hash]
		if len(files) == 0 {
			continue
		}

		candidateRelease := s.readCandidate(ctx, candidate.InstanceID, torrent, files, req).release
		manualTarget := torrentHasHash(torrent, manualHash)
		matchType := s.candidateMatchType(&pick, candidate.titleRescue, manualTarget, sourceRelease, candidateRelease, sourceFiles, files, tolerancePercent)
		if matchTypePriority(matchType) == 0 {
			continue
		}

		plan := buildCrossSeedAddPlan(*torrent, files, matchType, sourceRelease, candidateRelease, sourceFiles)
		if matchType == manualMatchType {
			plan.contentLayout = "Original"
			plan.savePathOverride = ""
		}
		pick.offer(&plan)
	}

	if pick.found {
		best := pick.best
		return &best, pick.rejectReason
	}
	if pick.rejectReason != "" {
		return nil, pick.rejectReason
	}
	if incompleteTorrents > 0 && incompleteTorrents == len(candidate.Torrents) {
		return nil, "All candidate torrents are incomplete (still downloading)"
	}
	return nil, "No matching torrents found with required files"
}

func (s *singleAdd) readCandidate(ctx context.Context, instanceID int, torrent *qbt.Torrent, files qbt.TorrentFiles, req *CrossSeedRequest) namedRelease {
	if req != nil && req.SearchDecision.admitted() &&
		instanceID == req.SearchDecision.SourceInstanceID &&
		req.SearchDecision.SourceHash.Is(torrent.Hash) {
		read, _ := s.readSearchSource(ctx, torrent, files)
		return read
	}
	return s.readSeason(torrent.Name, files)
}

func (s *singleAdd) candidateMatchType(
	pick *addPlanPick,
	titleRescue, manualTarget bool,
	sourceRelease, candidateRelease *rls.Release,
	sourceFiles, files qbt.TorrentFiles,
	tolerancePercent float64,
) string {
	if reject, reason := rejectSeasonPackFromEpisode(sourceRelease, candidateRelease); reject && !manualTarget {
		pick.reject(reason)
		return ""
	}

	if titleRescue {
		if !exactUsableFilePairing(sourceFiles, files, s.matcher().normalizer()) {
			pick.rejectReason = "Title rescue requires one exact-size partner for every usable file"
			return ""
		}
		return "size"
	}

	matchResult := s.matcher().getMatchTypeWithReason(candidateRelease, sourceRelease, files, sourceFiles, tolerancePercent)
	if matchResult.MatchType == "" && !manualTarget {
		pick.reject(matchResult.Reason)
		return ""
	}
	return cmp.Or(matchResult.MatchType, manualMatchType)
}
