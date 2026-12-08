// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"fmt"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/crossseedroute"
	"github.com/autobrr/qui/internal/services/linktree"
	"github.com/autobrr/qui/pkg/hardlinktree"
	"github.com/autobrr/qui/pkg/reflinktree"
)

type linkModeResult struct {
	Used                bool
	Success             bool
	RequiresFullRecheck bool
	FallbackToRegular   bool
	Result              InstanceCrossSeedResult
}

type linkMode struct {
	name                          string
	addedStatus, errorStatus      runresult.Reason
	enabled                       func(*models.Instance) bool
	poolMode                      string
	poolReplaceable               bool
	linkedPathsForResume          bool
	recoverMissingFilesWithResume bool
	regularFallbackOnCreateError  bool
}

const linkPlanFailed = "failed to build plan, aborting"

type linkAttempt struct {
	mode                             linkMode
	candidate                        CrossSeedCandidate
	logPrefix, torrentName, baseDirs string
	fallback                         bool
}

func (a *linkAttempt) logTreeError(level zerolog.Level, err error, what string) {
	log.WithLevel(level).Err(err).Int("instanceID", a.candidate.InstanceID).
		Str("torrentName", a.torrentName).Str("configuredDirs", a.baseDirs).Msg(a.logPrefix + what)
}

func (a *linkAttempt) failure(status runresult.Reason, message string) linkModeResult {
	return linkModeResult{Used: true, Result: a.candidate.newResult(status, message)}
}

func (a *linkAttempt) linkError(message string) linkModeResult {
	return a.failure(a.mode.errorStatus, message)
}

func (a *linkAttempt) fallBack(result linkModeResult, what, message string) linkModeResult {
	if !a.fallback {
		return a.linkError(message)
	}
	log.Info().Int("instanceID", a.candidate.InstanceID).Str("reason", message).Msg(a.logPrefix + what)
	return result
}

func (a *linkAttempt) handleError(message string) linkModeResult {
	return a.fallBack(linkModeResult{FallbackToRegular: true}, "failed, falling back to regular mode", message)
}

func (a *linkAttempt) fullRecheck(message string) linkModeResult {
	return a.fallBack(linkModeResult{RequiresFullRecheck: true, FallbackToRegular: true}, "filesystem fallback requires full regular-mode recheck", message)
}

func (a *linkAttempt) materializationError(message string) linkModeResult {
	if a.fallback {
		log.Warn().Int("instanceID", a.candidate.InstanceID).Str("reason", message).
			Msg(a.logPrefix + "materialization failed; regular fallback disabled to avoid adding into the matched torrent path")
	}
	return a.linkError(message)
}

func (a *linkAttempt) planError(message string) linkModeResult {
	if a.mode.regularFallbackOnCreateError {
		return a.handleError(message)
	}
	return a.materializationError(message)
}

func (a *linkAttempt) treeError(treeErr *linktree.Error) (string, func(string) linkModeResult, zerolog.Level, string) {
	message := fmt.Sprintf("Failed to create %s tree: %v", a.mode.name, treeErr.Err)
	handle, level, what := a.materializationError, zerolog.ErrorLevel, "failed to create link tree, aborting"
	if a.mode.regularFallbackOnCreateError {
		handle = a.fullRecheck
	}
	switch treeErr.Kind {
	case linktree.NoBaseDir:
		message, handle = fmt.Sprintf("No suitable base directory: %v", treeErr.Err), a.fullRecheck
		level, what = zerolog.WarnLevel, "no suitable base directory found"
	case linktree.NotSupported:
		message, handle = fmt.Sprintf("%s not supported: %v", a.mode.name, treeErr.Err), a.fullRecheck
		level, what = zerolog.WarnLevel, "filesystem does not support "+a.mode.name
	case linktree.InvalidPlan:
		message, handle, what = fmt.Sprintf("Failed to build %s plan: %v", a.mode.name, treeErr.Err), a.planError, linkPlanFailed
	case linktree.ConnectionLost:
		handle = a.linkError
	default:
		if shouldWarnForReflinkCreateError(treeErr.Err) {
			level = zerolog.WarnLevel
		}
	}
	if treeErr.Partial {
		message += "; a partial link tree can remain in " + treeErr.Dir
		handle = a.linkError
	}
	if errors.Is(treeErr.Err, hardlinktree.ErrTargetExists) {
		handle = a.materializationError
	}
	return message, handle, level, what
}

func (s *Service) routeSavePath(ctx context.Context, a *linkAttempt, d fsops.PathDialect, tree *linktree.Tree) (string, linkModeResult, bool) {
	route := a.candidate.route
	if route == nil {
		return tree.SavePath, linkModeResult{}, true
	}
	savePath, mapped := crossseedroute.ToCrossSeed(d, route.rows, tree.BaseDir, tree.SavePath)
	if !mapped {
		a.rollback(ctx, tree)
		err := fmt.Errorf("the cross-seed route has no row for base folder %s", tree.BaseDir)
		a.logTreeError(zerolog.ErrorLevel, err, linkPlanFailed)
		return "", a.planError(fmt.Sprintf("Failed to build %s plan: %v", a.mode.name, err)), false
	}
	if status, message, refused := s.checkVisible(ctx, route, d, tree.BaseDir, tree.Files[0].LinkPath); refused {
		a.rollback(ctx, tree)
		log.Warn().Int("instanceID", a.candidate.InstanceID).Str("torrentName", a.torrentName).Str("reason", message).
			Msg(a.logPrefix + "routed add stopped by the visibility check")
		return "", a.failure(status, message), false
	}
	return savePath, linkModeResult{}, true
}

func (s *Service) ensureLinkCategory(ctx context.Context, a *linkAttempt, d fsops.PathDialect, tree *linktree.Tree, category string) (string, string, string) {
	if category == "" {
		return "", "", ""
	}
	categorySavePath := linkCategorySavePath(d, tree, a.candidate.route)
	receiverID, _ := a.candidate.receiver()
	if _, err := s.ensureCrossCategory(ctx, receiverID, category, categorySavePath, false); err != nil {
		log.Warn().Err(err).
			Str("category", category).
			Str("savePath", categorySavePath).
			Msg(a.logPrefix + "failed to ensure category exists, continuing without category")
		return "", " WITHOUT category isolation", ""
	}
	return category, "", ", category: " + category
}

func createdLinks(tree *linktree.Tree) int {
	created := 0
	for _, f := range tree.Files {
		if f.Created {
			created++
		}
	}
	return created
}

func (a *linkAttempt) poolJoinError(err error, torrentHash string) error {
	if err == nil {
		return nil
	}
	err = fmt.Errorf("register partial pool admission: %w", err)
	log.Warn().Err(err).Str("mode", a.mode.poolMode).Int("instanceID", a.candidate.InstanceID).Str("torrentHash", torrentHash).
		Msg("[CROSSSEED] Partial pool registration failed after qBittorrent add")
	return err
}

func (a *linkAttempt) rollback(ctx context.Context, tree *linktree.Tree) {
	if err := tree.Rollback(ctx); err != nil {
		log.Warn().Err(err).Str("destDir", tree.SavePath).Msg(a.logPrefix + "failed to rollback link tree")
	}
}

func (s *Service) processHardlinkMode(
	ctx context.Context,
	check PreAddCheck,
	candidate CrossSeedCandidate,
	torrentBytes []byte,
	torrentHash, torrentName string,
	req *CrossSeedRequest,
	matchedTorrent *qbt.Torrent,
	matchType string,
	sourceFiles, candidateFiles qbt.TorrentFiles,
	props *qbt.TorrentProperties,
	baseCategory, crossCategory string,
) linkModeResult {
	return s.processLinkMode(ctx, check, candidate, torrentBytes, torrentHash, torrentName, req,
		matchedTorrent, matchType, sourceFiles, candidateFiles, props, baseCategory, crossCategory,
		linkMode{
			name:                         "hardlink",
			addedStatus:                  runresult.AddedHardlink,
			errorStatus:                  runresult.HardlinkError,
			enabled:                      func(instance *models.Instance) bool { return instance.UseHardlinks },
			poolMode:                     models.CrossSeedPartialPoolModeHardlink,
			linkedPathsForResume:         true,
			regularFallbackOnCreateError: true,
		})
}

func (s *Service) processReflinkMode(
	ctx context.Context,
	check PreAddCheck,
	candidate CrossSeedCandidate,
	torrentBytes []byte,
	torrentHash, torrentName string,
	req *CrossSeedRequest,
	matchedTorrent *qbt.Torrent,
	matchType string,
	sourceFiles, candidateFiles qbt.TorrentFiles,
	props *qbt.TorrentProperties,
	baseCategory, crossCategory string,
) linkModeResult {
	return s.processLinkMode(ctx, check, candidate, torrentBytes, torrentHash, torrentName, req,
		matchedTorrent, matchType, sourceFiles, candidateFiles, props, baseCategory, crossCategory,
		linkMode{
			name:                          "reflink",
			addedStatus:                   runresult.AddedReflink,
			errorStatus:                   runresult.ReflinkError,
			enabled:                       func(instance *models.Instance) bool { return instance.UseReflinks },
			poolMode:                      models.CrossSeedPartialPoolModeReflink,
			poolReplaceable:               true,
			recoverMissingFilesWithResume: true,
		})
}

func shouldWarnForReflinkCreateError(err error) bool {
	if !errors.Is(err, reflinktree.ErrReflinkUnsupported) {
		return false
	}

	type multiUnwrapper interface {
		error
		Unwrap() []error
	}

	_, joined := errors.AsType[multiUnwrapper](err)
	return !joined
}

func linkSources(d fsops.PathDialect, pairs []catalogFilePair, toLink []hardlinktree.TorrentFile, existing []hardlinktree.ExistingFile) ([]linktree.Link, error) {
	if len(pairs) > 0 {
		return catalogLinks(d, pairs, existing)
	}
	matched, err := hardlinktree.MatchFiles(toLink, existing)
	if err != nil {
		return nil, err
	}
	links := make([]linktree.Link, 0, len(matched))
	for _, m := range matched {
		links = append(links, linktree.Link{TorrentPath: m.RelPath, SourcePath: m.AbsPath})
	}
	return links, nil
}

type singleAddTorrent struct {
	hash, name                 string
	files                      qbt.TorrentFiles
	trackerDomain, indexerName string
}

func (s *Service) planSingleAddTree(
	ctx context.Context,
	backend fsops.Backend,
	instance *models.Instance,
	candidate CrossSeedCandidate,
	torrent singleAddTorrent,
	toLink []hardlinktree.TorrentFile,
	matchedFiles qbt.TorrentFiles,
	savePath string,
) (*linktree.TreePlan, error) {
	d := backend.Paths()
	existing := make([]hardlinktree.ExistingFile, 0, len(matchedFiles))
	for _, f := range matchedFiles {
		existing = append(existing, hardlinktree.ExistingFile{
			AbsPath: d.Join(savePath, d.FromSlash(f.Name)),
			RelPath: f.Name,
			Size:    f.Size,
		})
	}
	links, err := linkSources(d, candidate.filePairs, toLink, existing)
	if err != nil {
		return nil, &linktree.Error{Kind: linktree.InvalidPlan, Err: err}
	}

	torrentFiles := make([]string, 0, len(torrent.files))
	for _, f := range torrent.files {
		torrentFiles = append(torrentFiles, f.Name)
	}
	cfg, _ := linktree.ConfigOf(instance)
	var trackerFolder string
	if cfg.Preset == linktree.PresetByTracker {
		trackerFolder = linktree.TrackerFolderName(ctx, s.trackerCustomizationStore, torrent.trackerDomain, torrent.indexerName)
	}
	_, receiverName := candidate.receiver()
	return linktree.Plan(ctx, linktree.Request{
		Backend:        backend,
		Config:         cfg,
		TrackerFolder:  trackerFolder,
		InstanceFolder: receiverName,
		Torrent:        linktree.Torrent{InfoHash: torrent.hash, Name: torrent.name, Files: torrentFiles},
		Links:          links,
	})
}

func (s *Service) processLinkMode(
	ctx context.Context,
	check PreAddCheck,
	candidate CrossSeedCandidate,
	torrentBytes []byte,
	torrentHash, torrentName string,
	req *CrossSeedRequest,
	matchedTorrent *qbt.Torrent,
	matchType string,
	sourceFiles, candidateFiles qbt.TorrentFiles,
	props *qbt.TorrentProperties,
	_, crossCategory string,
	mode linkMode,
) linkModeResult {
	logPrefix := "[CROSSSEED] " + mode.name + " mode: "

	var instance *models.Instance
	var err error
	if candidate.route != nil {
		instance = candidate.route.source
	} else if instance, err = s.instanceStore.Get(ctx, candidate.InstanceID); err != nil || instance == nil {
		return linkModeResult{}
	}

	if !mode.enabled(instance) {
		return linkModeResult{}
	}

	a := &linkAttempt{mode, candidate, logPrefix, torrentName, instance.HardlinkBaseDir, instance.FallbackToRegularMode && candidate.route == nil}
	for _, file := range candidateFiles {
		if _, ok := safeTorrentRelativeFilePath(file.Name); !ok {
			return a.linkError(fmt.Sprintf("Unsafe candidate file path: %q", file.Name))
		}
	}

	toLink := selectExistingSourceFiles(sourceFiles, candidateFiles)
	if len(candidate.filePairs) > 0 {
		toLink = make([]hardlinktree.TorrentFile, 0, len(candidate.filePairs))
	}
	for _, pair := range candidate.filePairs {
		toLink = append(toLink, hardlinktree.TorrentFile{Path: pair.sourcePath, Size: sourceFiles[pair.sourceIndex].Size})
	}
	hasExtras := hasUnmaterializedSourceFiles(sourceFiles, toLink)
	addPolicy := PolicyForSourceFiles(sourceFiles)
	facts := AddFacts{
		LinkTree:            true,
		PendingFiles:        hasExtras,
		DiscMarker:          addPolicy.DiscMarker,
		Verify:              verifyReason(candidate, matchedTorrent.Hash, req, s.matcher().crossesFixTag(candidate, req, fixTagSides{local: matchedTorrent, localFiles: candidateFiles, incoming: s.matcher().readName(torrentName).release, incomingFiles: sourceFiles})),
		SizeOnlyAlbum:       isSizeOnlyGazelleAlbum(req),
		RecoverMissingFiles: mode.recoverMissingFilesWithResume,
		SkipRecheck:         req.SkipRecheck,
		SkipAutoResume:      req.SkipAutoResume,
	}

	threshold := coverageThresholdFromTolerance(defaultSizeMismatchTolerancePercent)
	coverage, linkedBytes, totalBytes := materializedCoverage(sourceFiles, toLink)
	linkedFiles := len(toLink)
	totalFiles := len(sourceFiles)
	switch v := facts.Verdict(); {
	case v.Refused:
		return a.failure(v.Status, v.Message)
	case instance.HardlinkBaseDir == "":
		log.Warn().Int("instanceID", candidate.InstanceID).Msg(logPrefix + "enabled but base directory is empty")
		return a.handleError(mode.name + " mode enabled but base directory is not configured")
	case !models.FilesystemCapabilitiesOf(instance).Write:
		log.Warn().Int("instanceID", candidate.InstanceID).Str("instanceName", candidate.InstanceName).
			Msg(logPrefix + "enabled but instance lacks filesystem write access")
		return a.handleError(fmt.Sprintf("Instance '%s' does not have filesystem write access", candidate.InstanceName))
	case len(candidateFiles) == 0:
		return a.handleError("No candidate files available for " + mode.name + " matching")
	case len(toLink) == 0:
		return a.handleError("No linkable files found (all source files are extras)")
	case hasExtras && coverage < threshold:
		message := belowThresholdMessage(mode.name, coverage, threshold, linkedBytes, totalBytes, linkedFiles, totalFiles)
		log.Info().
			Int("instanceID", candidate.InstanceID).
			Str("torrentName", torrentName).
			Float64("coverage", coverage).
			Float64("threshold", threshold).
			Int64("linkedBytes", linkedBytes).
			Int64("totalBytes", totalBytes).
			Int("linkedFiles", linkedFiles).
			Int("totalFiles", totalFiles).
			Msg(logPrefix + "skipping below-threshold match before add")
		return a.failure(runresult.BelowThreshold, message)
	}

	var backend fsops.Backend
	if candidate.route != nil {
		backend = candidate.route.backend
	} else if backend, err = s.getBackendForInstance(ctx, candidate.InstanceID, models.CapabilityWrite); err != nil {
		return a.handleError(fmt.Sprintf("no filesystem backend: %v", err))
	}
	d := backend.Paths()

	pooled := candidate.route == nil && s.partialPool.joinEnabled(ctx, instance, hasExtras, req, facts.Verify != VerifyNone || addPolicy.DiscLayout)
	var descriptors []partialPoolFileDescriptor
	var descErr error
	var replaceable map[string]struct{}
	if pooled {
		_, _, _, descriptors, descErr = partialPoolParsedIdentity(torrentBytes)
	}

	plan, err := s.planSingleAddTree(ctx, backend, instance, candidate, singleAddTorrent{
		hash:          torrentHash,
		name:          torrentName,
		files:         sourceFiles,
		trackerDomain: ParseTorrentAnnounceDomain(torrentBytes),
		indexerName:   req.IndexerName,
	}, toLink, candidateFiles, props.SavePath)
	var tree *linktree.Tree
	if err == nil {
		tree, err = plan.Create(ctx)
	}
	if treeErr, failed := errors.AsType[*linktree.Error](err); failed {
		message, handle, level, what := a.treeError(treeErr)
		a.logTreeError(level, err, what)
		return handle(message)
	}

	savePath, stopped, ok := s.routeSavePath(ctx, a, d, tree)
	if !ok {
		return stopped
	}
	crossCategory, isolationNote, categoryNote := s.ensureLinkCategory(ctx, a, d, tree, crossCategory)
	createdFiles := createdLinks(tree)
	log.Info().Int("instanceID", candidate.InstanceID).Str("torrentName", torrentName).Str("destDir", tree.SavePath).
		Int("fileCount", len(tree.Files)).Int("skippedExists", len(tree.Files)-createdFiles).Msg(logPrefix + "created link tree")

	if mode.poolReplaceable {
		replaceable = partialPoolReplaceableTargets(tree.SavePath, descriptors)
	}

	if addPolicy.DiscLayout {
		log.Info().
			Int("instanceID", candidate.InstanceID).
			Str("instanceName", candidate.InstanceName).
			Str("torrentHash", torrentHash).
			Str("discMarker", addPolicy.DiscMarker).
			Msg(logPrefix + "disc layout detected - torrent will be added paused and only resumed after full recheck")
	}

	log.Debug().
		Int("instanceID", candidate.InstanceID).
		Str("torrentName", torrentName).
		Str("savepath", savePath).
		Str("category", crossCategory).
		Bool("hasExtras", hasExtras).
		Bool("discLayout", addPolicy.DiscLayout).
		Int("linkedFiles", linkedFiles).
		Int("totalFiles", totalFiles).
		Msg(logPrefix + "adding torrent")

	facts.PoolMember = pooled
	if mode.linkedPathsForResume {
		facts.LinkedPaths = linkedTreePaths(toLink)
	}
	var pooledMember *models.CrossSeedPartialPoolMember
	var poolErr error
	added := s.adder.Add(ctx, AddRequest{
		Check:   check,
		Torrent: torrentBytes,
		Facts:   facts,
		Placement: AddPlacement{
			SavePath:      savePath,
			Category:      crossCategory,
			Tags:          buildCrossSeedTags(req.Tags, matchedTorrent.Tags, req.InheritSourceTags),
			ContentLayout: "Original",
		},
		AfterAdd: func(ctx context.Context, addedTorrentIDs []string) (string, bool) {
			switch {
			case !pooled:
				return "", true
			case descErr != nil:
				poolErr = fmt.Errorf("describe partial pool files: %w", descErr)
			default:
				_, pooledMember, poolErr = s.partialPool.join(ctx, candidate, torrentBytes, addedTorrentIDs, req, matchedTorrent,
					mode.poolMode, tree.SavePath, toLink, replaceable, descriptors)
			}
			poolErr = a.poolJoinError(poolErr, torrentHash)
			return "", poolErr == nil
		},
	})
	if added.Outcome == AddRefused {
		a.rollback(ctx, tree)
		log.Error().Str("reason", added.Message).Int("instanceID", candidate.InstanceID).Str("torrentName", torrentName).
			Int("rolledBackFiles", createdFiles).Msg(logPrefix + "failed to add torrent, aborting")
		return a.handleError(added.Message)
	}

	statusMsg := fmt.Sprintf("Added via %s mode%s (match: %s%s, files: %d/%d)", mode.name, isolationNote, matchType, categoryNote, linkedFiles, totalFiles) + added.Message
	if added.Outcome == AddPooled {
		s.partialPool.wake(partialPoolWake{poolID: pooledMember.PoolID})
		statusMsg += " - pooled completion pending"
	}
	if hasExtras {
		statusMsg += " (below threshold = remains paused for manual review)"
	}
	status := mode.addedStatus
	if poolErr != nil {
		statusMsg += fmt.Sprintf(" - qBittorrent added torrent, but pooled registration failed: %v; torrent remains stopped for manual intervention", poolErr)
		status = runresult.PartialPoolRegistrationError
	}

	result := candidate.newResult(status, statusMsg)
	result.Success = poolErr == nil
	result.partialPoolPending = pooledMember != nil
	result.MatchedTorrent = &MatchedTorrent{
		Hash:     matchedTorrent.Hash,
		Name:     matchedTorrent.Name,
		Progress: matchedTorrent.Progress,
		Size:     matchedTorrent.Size,
	}
	return linkModeResult{Used: true, Success: result.Success, Result: result}
}
