// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"iter"
	"path"
	"path/filepath"
	"slices"
	"sort"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/go-torrent/metainfo"
	"github.com/autobrr/rls"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/packoutcome"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/crossseedroute"
	"github.com/autobrr/qui/internal/services/linktree"
	"github.com/autobrr/qui/pkg/hardlinktree"
	"github.com/autobrr/qui/pkg/infohash"
	"github.com/autobrr/qui/pkg/releases"
)

var errLayoutMismatch = errors.New("layout_mismatch")

var errUnsafePieceBoundary = fmt.Errorf("%w: unsafe piece boundary with pending files", errLayoutMismatch)

var errSkippedRecheck = errors.New("skipped_recheck")

var errSkippedRecheckFixTag = errors.New("skipped_recheck_fix_tag")

var errCoverageDrifted = errors.New("coverage_drifted")

const seasonPackResumeSlack = 0.98

type episodeIdentity struct {
	series  int
	episode int
}

func rangeEpisodeIdentity(r *rls.Release) episodeIdentity {
	eps := r.SeriesEpisodes()
	first := eps[0]
	if i := slices.IndexFunc(eps, func(se []int) bool { return se[1] > 0 }); i >= 0 {
		first = eps[i]
	}
	return episodeIdentity{series: first[0], episode: first[1]}
}

type episodeMatch struct {
	manual      bool
	torrentHash string
	contentPath string
	category    string
	name        string
	release     *rls.Release
	titles      []string
}

type seasonPackLocalFile struct {
	sourcePath string
	size       int64
	release    *rls.Release
	packFile   string
	fixTag     bool
}

type seasonPackPlanBuild struct {
	plan              *linktree.TreePlan
	tree              *linktree.Tree
	backend           fsops.Backend
	links             []linktree.Link
	materializedPaths map[string]struct{}
	linkedBytes       int64
	totalBytes        int64
	totalFiles        int
	fixTag            bool
}

type seasonPackMatchOptions struct {
	skipRepackCompare  bool
	simplifyHDRCompare bool
	simplifyWEBCompare bool
	skipYearCompare    bool
}

func (b *seasonPackPlanBuild) hasPendingFiles() bool {
	if b == nil {
		return false
	}
	return len(b.materializedPaths) < b.totalFiles
}

func seasonPackMatchOptionsFromSettings(settings *models.CrossSeedAutomationSettings) seasonPackMatchOptions {
	opts := seasonPackMatchOptions{
		skipRepackCompare: true,
	}
	if settings == nil {
		return opts
	}

	opts.skipRepackCompare = settings.SeasonPackSkipRepackCompare
	opts.simplifyHDRCompare = settings.SeasonPackSimplifyHDRCompare
	opts.simplifyWEBCompare = settings.SeasonPackSimplifyWEBCompare
	opts.skipYearCompare = settings.SeasonPackSkipYearCompare

	return opts
}

type seasonPackPrep struct {
	manual         bool
	heldOnly       bool
	skipAutoResume bool
	rejected       map[string]string
	settings       *models.CrossSeedAutomationSettings
	packName       string
	packRelease    *rls.Release
	meta           TorrentMetadata
	torrentBytes   []byte
	packEpisodes   map[episodeIdentity]packEpisodeOrigin
	totalEpisodes  int
	eligible       []*models.Instance
	threshold      float64
	aliasTitles    []string
	sonarrAnswers  bool
}

const seasonPackNoEligibleInstances = "no instances with hardlink/reflink mode and filesystem write access (Local Filesystem Access, or SSH access, in instance settings)"

const seasonPackUnconfirmed = "files do not confirm a season pack"

const seasonPackNoEpisodeFiles = "no playable episode files found in torrent"

func (s *Service) prepareSeasonPackLocally(ctx context.Context, torrentName, torrentData string, instanceIDs []int, autonomous, needsTorrent bool) (*seasonPackPrep, packoutcome.Outcome, string, error) {
	settings, err := s.GetAutomationSettings(ctx)
	if err != nil {
		return nil, packoutcome.Outcome{}, "", fmt.Errorf("load automation settings: %w", err)
	}
	if autonomous {
		if !settings.SeasonPackAutomationEnabled {
			return nil, packoutcome.Disabled, "", nil
		}
	} else if !settings.SeasonPackEnabled {
		return nil, packoutcome.Disabled, "", nil
	}
	switch {
	case needsTorrent && (torrentName == "" || torrentData == ""):
		return nil, packoutcome.InvalidPayload, "torrentName and torrentData are required", nil
	case torrentName == "":
		return nil, packoutcome.InvalidPayload, "torrentName is required", nil
	}

	prep := newSeasonPackPrep(torrentName, s.matcher().parseSeasonPackName(torrentName), settings)
	problem, problemText := seasonPackTorrentReadable, ""
	if prep != nil && needsTorrent {
		problem, problemText = s.readSeasonPackTorrent(prep, torrentData)
	}
	if prep == nil || problem == seasonPackTorrentUnconfirmed || !needsTorrent && releases.SeasonNeedsFiles(prep.packRelease) {
		return nil, packoutcome.NotSeasonPack, fmt.Sprintf("release %q is not a season pack", torrentName), nil
	}
	if problem != seasonPackTorrentReadable {
		return nil, problem.outcome(), problemText, nil
	}

	instances, resolveErr := s.resolveInstances(ctx, instanceIDs)
	if resolveErr != nil {
		return nil, packoutcome.Outcome{}, "", fmt.Errorf("resolve instances: %w", resolveErr)
	}

	prep.eligible = filterLinkEligible(instances)
	if len(prep.eligible) == 0 {
		return nil, packoutcome.NoEligibleInstance, seasonPackNoEligibleInstances, nil
	}
	return prep, packoutcome.Outcome{}, "", nil
}

func newSeasonPackPrep(name string, packRelease *rls.Release, settings *models.CrossSeedAutomationSettings) *seasonPackPrep {
	if !isTVSeasonPack(packRelease) {
		return nil
	}
	prep := &seasonPackPrep{
		settings:    settings,
		packName:    name,
		packRelease: packRelease,
		threshold:   settings.SeasonPackCoverageThreshold,
	}
	if prep.threshold <= 0 {
		prep.threshold = 0.75
	}
	return prep
}

func (s *Service) readSeasonPackTorrent(prep *seasonPackPrep, torrentData string) (seasonPackTorrentProblem, string) {
	torrentBytes, err := base64.StdEncoding.DecodeString(torrentData)
	if err != nil {
		torrentBytes, err = decodeBase64Variants(torrentData)
	}
	if err != nil {
		return seasonPackTorrentUnreadable, "failed to decode torrent data"
	}
	meta, err := ParseTorrentMetadataWithInfo(torrentBytes)
	if err != nil {
		return seasonPackTorrentUnreadable, "failed to parse torrent metadata"
	}
	if releases.SeasonNeedsFiles(prep.packRelease) && !isTVSeasonPack(s.readSeason(prep.packName, meta.Files).seasonPack()) {
		return seasonPackTorrentUnconfirmed, seasonPackUnconfirmed
	}
	prep.torrentBytes, prep.meta = torrentBytes, meta
	prep.packEpisodes = s.matcher().extractPackEpisodes(meta.Files, prep.packRelease)
	if len(prep.packEpisodes) == 0 {
		return seasonPackTorrentNoEpisodeFiles, seasonPackNoEpisodeFiles
	}
	return seasonPackTorrentReadable, ""
}

func (s *Service) lookUpSeason(ctx context.Context, prep *seasonPackPrep) {
	season := s.lookupSeasonPackEpisodeTotal(ctx, prep.packName, prep.packRelease)
	prep.aliasTitles, prep.sonarrAnswers = season.titles, season.fromSonarr
	prep.totalEpisodes = max(len(prep.packEpisodes), season.total)
	if prep.totalEpisodes == 0 {
		prep.totalEpisodes = -1
	}
}

func (s *Service) checkSeasonPack(ctx context.Context, req seasonPackRequest) (*seasonPackCheckResult, error) {
	prep, refusal, message, prepErr := s.prepareSeasonPackLocally(ctx, req.name, req.torrentData, req.instanceIDs, false, req.torrentData != "")
	if prep == nil {
		if prepErr != nil {
			return nil, prepErr
		}
		resp := &seasonPackCheckResult{reason: refusal.Code(), message: message}
		resp.run = checkRun(req.name, resp, 0)
		return resp, nil
	}

	lookup := s.seasonPackLookup(ctx, prep, prep.eligible)
	defer lookup.refreshStale()
	if seasonPackNotHeld(ctx, lookup) {
		log.Trace().Str("torrentName", req.name).Msg("season pack: check found no held episode")
		return buildCheckResponse(nil, nil, 0, prep.threshold, false), nil
	}
	return s.checkPreparedSeasonPack(ctx, prep, lookup)
}

func (s *Service) checkPreparedSeasonPack(ctx context.Context, prep *seasonPackPrep, lookup *heldLookup) (*seasonPackCheckResult, error) {
	s.lookUpSeason(ctx, prep)
	lookup.addTitles(prep.aliasTitles)

	matches, _, sourceFiltered, err := s.computeCoverage(ctx, prep, lookup)
	if err == nil && len(prep.passing(matches)) == 0 && lookup.awaitDueSyncs(ctx) {
		matches, _, sourceFiltered, err = s.computeCoverage(ctx, prep, lookup)
	}
	if err != nil {
		return nil, err
	}

	if prep.totalEpisodes == -1 {
		return checkSeasonPackNoThreshold(prep.packName, matches, sourceFiltered), nil
	}
	passing := prep.passing(matches)
	resp := buildCheckResponse(passing, matches, prep.totalEpisodes, prep.threshold, sourceFiltered)
	resp.run = checkRun(prep.packName, resp, prep.totalEpisodes)
	return resp, nil
}

func (prep *seasonPackPrep) passing(matches []seasonPackCoverage) []seasonPackCoverage {
	if prep.totalEpisodes == -1 {
		return matches
	}
	var passing []seasonPackCoverage
	for _, m := range matches {
		if m.coverage >= prep.threshold {
			passing = append(passing, m)
		}
	}
	return passing
}

func checkSeasonPackNoThreshold(torrentName string, matches []seasonPackCoverage, sourceFiltered bool) *seasonPackCheckResult {
	if len(matches) > 0 {
		best := matches[0]
		for i := range matches[1:] {
			if matches[i+1].matched > best.matched {
				best = matches[i+1]
			}
		}
		resp := &seasonPackCheckResult{
			ready:            true,
			message:          fmt.Sprintf("%d instance(s) have matching episodes (threshold skipped, no episode total available)", len(matches)),
			matches:          matches,
			best:             best,
			thresholdSkipped: true,
		}
		resp.run = checkRunNoThreshold(torrentName, best.matched, best.instanceID)
		return resp
	}

	resp := noMatchesResult(sourceFiltered)
	resp.thresholdSkipped = true
	resp.run = checkRun(torrentName, resp, 0)
	return resp
}

func (s *Service) applySeasonPack(ctx context.Context, req seasonPackRequest) (*seasonPackApplyResult, error) {
	prep, refusal, message, prepErr := s.prepareSeasonPackLocally(ctx, req.name, req.torrentData, req.instanceIDs, req.autonomous, true)
	if prep == nil {
		if prepErr != nil {
			return nil, prepErr
		}
		s.recordApplyRun(ctx, req.name, refusal, message, 0, 0, 0, 0, 0, "")
		return &seasonPackApplyResult{outcome: refusal, message: message}, nil
	}

	return s.applyPreparedSeasonPack(ctx, prep, req.indexer)
}

func (s *Service) applyPreparedSeasonPack(ctx context.Context, prep *seasonPackPrep, indexer string) (*seasonPackApplyResult, error) {
	hashes := collectHashes(prep.meta)
	pack, release := s.seasonPackApplies.claim(hashes[0])
	defer release()
	s.lookUpSeason(ctx, prep)
	giveUp, err := pack.takeTurn(ctx)
	if err != nil {
		return nil, err
	}
	defer giveUp()

	checks := make(map[int]PreAddCheck, len(prep.eligible))
	routes := make(map[int]*candidateRoute)
	unblocked := make([]*models.Instance, 0, len(prep.eligible))
	blockedID := 0
	for _, inst := range prep.eligible {
		route, routeErr := s.placement.routeOf(ctx, inst.ID)
		if routeErr != nil {
			status, message := routeFailure(routeErr)
			outcome := seasonPackRouteOutcome(status)
			s.recordApplyRun(ctx, prep.packName, outcome, message, inst.ID, route.receiverOf(0), 0, prep.totalEpisodes, 0, "")
			return &seasonPackApplyResult{outcome: outcome, message: message, instanceID: inst.ID}, nil
		}
		receiverID := route.receiverOf(inst.ID)
		routes[inst.ID] = route
		check, refusal := s.adder.Check(ctx, receiverID, AddFacts{}, hashes...)
		if refusal == nil && pack.addedTo[receiverID] {
			refusal = &AddResult{Status: runresult.Exists, Message: existsInThisInstance}
		}
		switch {
		case refusal == nil:
			checks[inst.ID] = check
			unblocked = append(unblocked, inst)
		case refusal.Status == runresult.Blocked:
			blockedID = cmp.Or(blockedID, inst.ID)
		case refusal.Status == runresult.Exists:
			message := fmt.Sprintf("torrent already exists on instance %d", receiverID)
			if refusal.Message != existsInThisInstance {
				message = refusal.Message
			}
			s.recordApplyRun(ctx, prep.packName, packoutcome.AlreadyExists, "", inst.ID, receiverID, 0, prep.totalEpisodes, 0, "")
			return &seasonPackApplyResult{outcome: packoutcome.AlreadyExists, message: message, instanceID: inst.ID}, nil
		default:
			outcome, message := packoutcome.ExistingCheckFailed, fmt.Sprintf("failed to check existing torrents on instance %d: %v", receiverID, refusal.Err)
			if strings.HasPrefix(refusal.Message, blocklistCheckFailed) {
				outcome, message = packoutcome.BlocklistCheckFailed, fmt.Sprintf("failed to check cross-seed blocklist on instance %d: %v", receiverID, refusal.Err)
			}
			s.recordApplyRun(ctx, prep.packName, outcome, message, inst.ID, receiverID, 0, prep.totalEpisodes, 0, "")
			return &seasonPackApplyResult{outcome: outcome, message: message, instanceID: inst.ID}, nil
		}
	}
	if len(unblocked) == 0 {
		blockedOn := routes[blockedID].receiverOf(blockedID)
		s.recordApplyRun(ctx, prep.packName, packoutcome.Blocked, "", blockedID, blockedOn, 0, prep.totalEpisodes, 0, "")
		return &seasonPackApplyResult{
			outcome:    packoutcome.Blocked,
			message:    fmt.Sprintf("torrent is on the cross-seed blocklist for instance %d", blockedOn),
			instanceID: blockedID,
		}, nil
	}
	prep.eligible = unblocked

	lookup := s.seasonPackLookup(ctx, prep, prep.eligible)
	defer lookup.refreshStale()
	matches, matchedTitles, _, err := s.computeCoverage(ctx, prep, lookup)
	if err != nil {
		message := err.Error()
		s.recordApplyRun(ctx, prep.packName, packoutcome.CoverageCheckFailed, message, 0, 0, 0, prep.totalEpisodes, 0, "")
		return &seasonPackApplyResult{
			outcome: packoutcome.CoverageCheckFailed,
			message: message,
		}, nil
	}

	winner := selectWinner(matches, prep.threshold)
	if winner == nil {
		best := selectWinner(matches, 0)
		bestInstance, bestMatched, bestCoverage := 0, 0, 0.0
		if best != nil {
			bestInstance, bestMatched, bestCoverage = best.instanceID, best.matched, best.coverage
		}
		s.recordApplyRun(ctx, prep.packName, packoutcome.TooFewUsableEpisodes, "no instance meets coverage threshold at apply time", bestInstance, routes[bestInstance].receiverOf(bestInstance), bestMatched, prep.totalEpisodes, bestCoverage, "")
		return &seasonPackApplyResult{
			outcome:    packoutcome.TooFewUsableEpisodes,
			message:    "coverage no longer meets threshold",
			instanceID: bestInstance,
		}, nil
	}

	linkMode := determineLinkMode(prep.eligible, winner.instanceID)
	inst := findInstance(prep.eligible, winner.instanceID)
	route := routes[winner.instanceID]
	if route != nil {
		if status, message, refused := s.placement.loadSource(ctx, route, winner.instanceID); refused {
			outcome := seasonPackRouteOutcome(status)
			s.recordApplyRun(ctx, prep.packName, outcome, message, winner.instanceID, route.crossSeed.ID, winner.matched, prep.totalEpisodes, winner.coverage, "")
			return &seasonPackApplyResult{outcome: outcome, message: message, instanceID: winner.instanceID}, nil
		}
		inst = route.source
		linkMode = determineLinkMode([]*models.Instance{inst}, inst.ID)
	}

	planBuild, episodes, err := s.assembleSeasonPack(ctx, prep, inst, route, winner, matchedTitles[winner.instanceID], linkMode, indexer)
	if err != nil {
		return s.failApply(ctx, prep.packName, err, prep, winner, route.receiverOf(winner.instanceID))
	}

	crossCategory := s.placement.resolveSeasonPackCategory(ctx, prep, indexer, episodes)
	result, err := s.addSeasonPack(ctx, prep, inst, route, checks[inst.ID], planBuild, episodes, crossCategory, prep.settings.SeasonPackTags, linkMode, prep.packName)
	if err == nil && result.outcome.Applied() {
		pack.addedTo[result.addedInstanceID] = true
	}
	return result, err
}

func seasonPackSavePath(route *candidateRoute, d fsops.PathDialect, baseDir, savePath string) (string, bool) {
	if route == nil {
		return savePath, true
	}
	return crossseedroute.ToCrossSeed(d, route.rows, baseDir, savePath)
}

func (s *Service) addSeasonPack(
	ctx context.Context, prep *seasonPackPrep, inst *models.Instance, route *candidateRoute, check PreAddCheck, planBuild *seasonPackPlanBuild,
	episodes map[episodeIdentity]episodeMatch, crossCategory string, tags []string, linkMode, torrentName string,
) (*seasonPackApplyResult, error) {
	receiverID := route.receiverOf(inst.ID)
	fail := func(outcome packoutcome.Outcome, cause, message string) (*seasonPackApplyResult, error) {
		if rollbackErr := planBuild.tree.Rollback(ctx); rollbackErr != nil {
			log.Warn().Err(rollbackErr).Str("torrentName", torrentName).Msg("season pack: failed to rollback after add failure")
		}
		s.recordApplyRun(ctx, torrentName, outcome, cause, inst.ID, receiverID, len(episodes), prep.totalEpisodes, float64(len(episodes))/float64(prep.totalEpisodes), linkMode)
		return &seasonPackApplyResult{outcome: outcome, message: message, instanceID: inst.ID}, nil
	}
	tree, d := planBuild.tree, planBuild.backend.Paths()
	savePath, mapped := seasonPackSavePath(route, d, tree.BaseDir, tree.SavePath)
	if !mapped {
		message := "the cross-seed route has no row for base folder " + tree.BaseDir
		return fail(packoutcome.LinkFailed, message, message)
	}
	if route != nil {
		if status, message, refused := s.placement.checkVisible(ctx, route, d, tree.BaseDir, tree.Files[0].LinkPath); refused {
			return fail(seasonPackRouteOutcome(status), message, message)
		}
	}

	if _, err := s.placement.ensureCrossCategory(ctx, receiverID, crossCategory, "", false); err != nil {
		log.Warn().Err(err).Str("torrentName", torrentName).Str("category", crossCategory).Msg("season pack: failed to ensure cross-seed category exists")
	}

	facts := seasonPackFacts(prep, planBuild)
	if linkMode == "hardlink" || facts.Verify != VerifyNone {
		facts.LinkedPaths = planBuild.materializedPaths
	}
	if linkMode == "hardlink" {
		facts.SeasonPackRun = &models.SeasonPackRun{
			TorrentName:     torrentName,
			Phase:           "resume",
			InstanceID:      &inst.ID,
			AddedInstanceID: &receiverID,
			MatchedEpisodes: len(episodes),
			TotalEpisodes:   prep.totalEpisodes,
			Coverage:        float64(len(episodes)) / float64(prep.totalEpisodes),
			LinkMode:        linkMode,
		}
	}
	added := s.adder.Add(ctx, AddRequest{
		Check:   check,
		Torrent: prep.torrentBytes,
		Facts:   facts,
		Placement: AddPlacement{
			SavePath:      savePath,
			Category:      crossCategory,
			Tags:          tags,
			ContentLayout: "Original",
		},
	})
	if added.Outcome == AddRefused {
		cause := added.Message
		if added.Err != nil {
			cause = added.Err.Error()
		}
		return fail(packoutcome.AddRefused, cause, "failed to add torrent to qbittorrent")
	}

	message := ""
	if added.Outcome == AddSettling {
		switch outcome := added.Settled; {
		case outcome.QueueFull && outcome.RecheckFailed:
			message = "torrent added paused; automatic recheck failed"
		case outcome.QueueFull:
			message = "torrent added paused; automatic resume queue is full"
		case outcome.RecheckFailed:
			message = "torrent added paused; automatic recheck failed, retry queued"
		default:
			message = "torrent added paused; recheck queued"
		}
		if facts.Verify == VerifyFixTag {
			message += "; a linked episode has a different REPACK, PROPER, RERIP or version tag than the season pack"
		}
	}

	matched := len(episodes)
	coverage := float64(matched) / float64(prep.totalEpisodes)
	s.recordApplyRun(ctx, torrentName, packoutcome.Applied, message, inst.ID, receiverID, matched, prep.totalEpisodes, coverage, linkMode)

	return &seasonPackApplyResult{
		recheck:         added.Settled.recheck,
		outcome:         packoutcome.Applied,
		message:         message,
		instanceID:      inst.ID,
		addedInstanceID: receiverID,
		matched:         matched,
		total:           prep.totalEpisodes,
		coverage:        coverage,
		linkMode:        linkMode,
	}, nil
}

func seasonPackFacts(prep *seasonPackPrep, planBuild *seasonPackPlanBuild) AddFacts {
	verify := VerifyNone
	if planBuild.fixTag {
		verify = VerifyFixTag
	}
	return AddFacts{
		LinkTree:         true,
		Verify:           verify,
		PendingFiles:     planBuild.hasPendingFiles(),
		ManualAssembly:   prep.manual,
		SeasonPackLinked: float64(planBuild.linkedBytes) / float64(planBuild.totalBytes),
		SkipRecheck:      prep.settings.SkipRecheck,
		SkipAutoResume:   prep.skipAutoResume,
	}
}

func (s *Service) assembleSeasonPack(
	ctx context.Context,
	prep *seasonPackPrep,
	inst *models.Instance,
	route *candidateRoute,
	winner *seasonPackCoverage,
	matchedTitles map[string][]string,
	linkMode string,
	indexer string,
) (*seasonPackPlanBuild, map[episodeIdentity]episodeMatch, error) {
	if inst == nil {
		return nil, nil, fmt.Errorf("%w: no instance found for winner", errLayoutMismatch)
	}
	if inst.HardlinkBaseDir == "" {
		return nil, nil, fmt.Errorf("%w: hardlink base dir not configured on instance %d", errLayoutMismatch, inst.ID)
	}

	lookup := s.seasonPackLookup(ctx, prep, []*models.Instance{inst})
	torrents, err := s.seasonPackTorrents(ctx, prep, lookup, matchedTitles)(inst.ID)
	if err != nil {
		return nil, nil, fmt.Errorf("link_failed: %w", err)
	}

	candidates, _ := s.matchEpisodeTorrents(inst.ID, torrents, prep.packName, prep.packRelease, prep.packEpisodes, prep.settings, prep.aliasTitles)
	if len(candidates) < winner.matched {
		return nil, nil, fmt.Errorf("%w: episode count drifted during apply", errLayoutMismatch)
	}

	planBuild, episodes, err := s.planSeasonPack(ctx, prep, inst, route, candidates, linkMode, indexer)
	if err != nil {
		return nil, nil, err
	}
	if err := createSeasonPackTree(ctx, planBuild); err != nil {
		return nil, nil, err
	}
	return planBuild, episodes, nil
}

func (s *Service) planSeasonPack(
	ctx context.Context, prep *seasonPackPrep, inst *models.Instance, route *candidateRoute,
	candidates map[episodeIdentity][]episodeMatch, linkMode, indexer string,
) (*seasonPackPlanBuild, map[episodeIdentity]episodeMatch, error) {
	backend, presetName := fsops.Backend(nil), inst.Name
	if route != nil {
		backend, presetName = route.backend, route.crossSeed.Name
	} else {
		var err error
		if backend, err = s.placement.getBackendForInstance(ctx, inst.ID, models.CapabilityWrite); err != nil {
			return nil, nil, fmt.Errorf("no filesystem backend: %w", err)
		}
	}
	d := backend.Paths()

	episodes, localFiles, err := s.resolveSeasonPackLocalFilesForCandidates(ctx, d, inst.ID, candidates, prep.meta.Files, prep.packRelease, prep.packName, prep.settings, prep.aliasTitles, prep.rejected)
	if err != nil {
		return nil, nil, err
	}
	if !prep.manual && float64(len(episodes)) < float64(prep.totalEpisodes)*prep.threshold {
		return nil, nil, fmt.Errorf("%w: local files cover %d/%d episodes, below coverage threshold", errCoverageDrifted, len(episodes), prep.totalEpisodes)
	}

	if prep.manual {
		for id, file := range localFiles {
			info, statErr := backend.Stat(ctx, file.sourcePath)
			if statErr != nil || !info.Mode.IsRegular() || info.Size != file.size {
				prep.rejected[episodes[id].torrentHash] = "local_file_unavailable"
				delete(episodes, id)
				delete(localFiles, id)
			}
		}
	}

	planBuild, err := s.matcher().buildSeasonPackPlan(d, prep.meta.Files, localFiles)
	if err != nil {
		return nil, episodes, err
	}
	planBuild.backend = backend
	planBuild.plan, err = s.placement.planSeasonPackTree(ctx, prep, inst, planBuild, presetName, indexer)
	if err != nil {
		return nil, nil, seasonPackPlanError(err)
	}
	facts := seasonPackFacts(prep, planBuild)
	if v := facts.Verdict(); v.Refused {
		if v.Status == runresult.SkippedRecheckFixTag {
			return nil, nil, fmt.Errorf("%w: a linked episode has a different REPACK, PROPER, RERIP or version tag than the season pack and needs a recheck, but Skip Recheck is enabled", errSkippedRecheckFixTag)
		}
		return nil, nil, fmt.Errorf("%w: incomplete season pack requires recheck, but Skip Recheck is enabled", errSkippedRecheck)
	}

	var pieceSafety PieceBoundarySafetyResult
	facts.UnsafePieces, pieceSafety = hasUnsafeSeasonPackPendingFiles(prep.meta.Info, planBuild.materializedPaths)
	facts.ReflinkAdd = linkMode == "reflink"
	facts.SkipPieceBoundaryCheck = prep.settings.SkipPieceBoundarySafetyCheck
	if facts.Verdict().Refused {
		return planBuild, episodes, fmt.Errorf("%w: %s", errUnsafePieceBoundary, pieceSafety.Reason)
	}

	return planBuild, episodes, nil
}

func (s *placement) planSeasonPackTree(
	ctx context.Context, prep *seasonPackPrep, inst *models.Instance, planBuild *seasonPackPlanBuild, presetName, indexer string,
) (*linktree.TreePlan, error) {
	cfg, _ := linktree.ConfigOf(inst)
	var trackerFolder string
	if cfg.Preset == linktree.PresetByTracker {
		trackerFolder = linktree.TrackerFolderName(ctx, s.trackerCustomizationStore, ParseTorrentAnnounceDomain(prep.torrentBytes), indexer)
	}
	torrentFiles := make([]string, 0, len(prep.meta.Files))
	for _, f := range prep.meta.Files {
		torrentFiles = append(torrentFiles, f.Name)
	}
	return linktree.Plan(ctx, linktree.Request{
		Backend:        planBuild.backend,
		Config:         cfg,
		TrackerFolder:  trackerFolder,
		InstanceFolder: presetName,
		Torrent:        linktree.Torrent{InfoHash: collectHashes(prep.meta)[0].String(), Name: prep.meta.Name, Files: torrentFiles},
		Links:          planBuild.links,
	})
}

func createSeasonPackTree(ctx context.Context, planBuild *seasonPackPlanBuild) error {
	tree, err := planBuild.plan.Create(ctx)
	if err != nil {
		return seasonPackCreateError(err)
	}
	planBuild.tree = tree
	return nil
}

func seasonPackPlanError(err error) error {
	failure, ok := errors.AsType[*linktree.Error](err)
	if !ok {
		return fmt.Errorf("%w: %w", errLayoutMismatch, err)
	}
	if failure.Kind == linktree.NoBaseDir || failure.Kind == linktree.ConnectionLost {
		return fmt.Errorf("%w: no base directory on same filesystem as season pack sources (last error: %w)", errLayoutMismatch, failure.Err)
	}
	return fmt.Errorf("%w: %w", errLayoutMismatch, failure.Err)
}

func seasonPackCreateError(err error) error {
	failure, ok := errors.AsType[*linktree.Error](err)
	switch {
	case !ok:
		return fmt.Errorf("link_failed: %w", err)
	case failure.Kind == linktree.NoBaseDir:
		return seasonPackPlanError(err)
	case failure.Partial:
		return fmt.Errorf("link_failed: %w", errors.Join(failure.Err, fmt.Errorf("rollback failed: a partial link tree can remain in %s", failure.Dir)))
	}
	return fmt.Errorf("link_failed: %w", failure.Err)
}

func (s *Service) failApply(
	ctx context.Context,
	torrentName string,
	err error,
	prep *seasonPackPrep,
	winner *seasonPackCoverage,
	addedInstanceID int,
) (*seasonPackApplyResult, error) {
	outcome := seasonPackFailureOutcome(err)
	s.recordApplyRun(ctx, torrentName, outcome, err.Error(), winner.instanceID, addedInstanceID, winner.matched, prep.totalEpisodes, winner.coverage, "")
	return &seasonPackApplyResult{outcome: outcome, message: err.Error(), instanceID: winner.instanceID}, nil
}

func findInstance(instances []*models.Instance, id int) *models.Instance {
	for _, inst := range instances {
		if inst.ID == id {
			return inst
		}
	}
	return nil
}

func (m matcher) parseSeasonPackEpisodePayload(
	fileName string,
	torrentRelease *rls.Release,
) (release *rls.Release, seasonlessOrigin, ok bool) {
	ext := strings.ToLower(path.Ext(fileName))
	if !releases.IsVideoExtension(ext) {
		return nil, false, false
	}
	if shouldIgnoreFile(fileName, m.normalizer()) {
		return nil, false, false
	}

	parsed := m.parseFileRelease(path.Base(fileName))
	if releases.IsEpisodeRange(parsed) {
		first := *parsed
		id := rangeEpisodeIdentity(parsed)
		first.Type, first.Series, first.Episode = rls.Episode, id.series, id.episode
		parsed = &first
	}
	if !isTVEpisode(parsed) {
		return nil, false, false
	}
	seasonlessOrigin = parsed.Series == 0

	enriched := enrichReleaseFromTorrent(parsed, torrentRelease)
	if torrentRelease != nil && torrentRelease.Series > 0 && enriched.Series != torrentRelease.Series {
		return nil, false, false
	}

	return enriched, seasonlessOrigin, true
}

const notInPackReason = "episode not in pack"

func packEpisodeRejectReason(inPack bool) string {
	if inPack {
		return "episode numbering mismatch"
	}
	return notInPackReason
}

type packEpisodeOrigin struct {
	absolute bool
	seasoned bool
	file     qbt.TorrentFile
}

func seasonlessFilesPerSeason(pack *rls.Release, lowestEpisode int) bool {
	return pack != nil && releases.SeasonlessFilesPerSeason(cmp.Or(pack.Series, inferredSeasonNumeral(pack)), lowestEpisode)
}

func (read namedRelease) seasonPack() *rls.Release {
	if read.unresolvedSeason() {
		return nil
	}
	return withInferredSeason(read.release)
}

func (m matcher) parseSeasonPackName(name string) *rls.Release {
	return withInferredSeason(m.parseReleaseName(name))
}

func withInferredSeason(release *rls.Release) *rls.Release {
	season := inferredSeasonNumeral(release)
	if season == 0 {
		return release
	}
	pack := *release
	pack.Type, pack.Series = rls.Series, season
	return &pack
}

func (m matcher) extractPackEpisodes(files qbt.TorrentFiles, packRelease *rls.Release) map[episodeIdentity]packEpisodeOrigin {
	episodes := make(map[episodeIdentity]packEpisodeOrigin)

	minSeasonlessEpisode := -1
	for _, f := range files {
		parsed, seasonlessOrigin, ok := m.parseSeasonPackEpisodePayload(f.Name, packRelease)
		if !ok {
			continue
		}
		if seasonlessOrigin && (minSeasonlessEpisode < 0 || parsed.Episode < minSeasonlessEpisode) {
			minSeasonlessEpisode = parsed.Episode
		}

		id := episodeIdentity{series: parsed.Series, episode: parsed.Episode}
		origin := episodes[id]
		origin.file = f
		if seasonlessOrigin {
			origin.absolute = true
		} else {
			origin.seasoned = true
		}
		episodes[id] = origin
	}

	if minSeasonlessEpisode >= 0 && seasonlessFilesPerSeason(packRelease, minSeasonlessEpisode) {
		for id, origin := range episodes {
			if origin.absolute {
				episodes[id] = packEpisodeOrigin{seasoned: true, file: origin.file}
			}
		}
	}

	return episodes
}

func filterLinkEligible(instances []*models.Instance) []*models.Instance {
	var eligible []*models.Instance
	for _, inst := range instances {
		if !models.FilesystemCapabilitiesOf(inst).Write {
			continue
		}
		switch {
		case inst.UseHardlinks && inst.HardlinkBaseDir != "":
			eligible = append(eligible, inst)
		case inst.UseReflinks && inst.HardlinkBaseDir != "":
			eligible = append(eligible, inst)
		}
	}
	return eligible
}

func seasonPackPolicy(settings *models.CrossSeedAutomationSettings) matchPolicy {
	return matchPolicy{
		SizeTolerancePercent:       defaultSizeMismatchTolerancePercent,
		AllowMissingCandidateGroup: true,
		SeasonPack:                 seasonPackMatchOptionsFromSettings(settings),
	}
}

func asEpisode(release *rls.Release, episode int) *rls.Release {
	copied := *release
	copied.Type, copied.Episode = rls.Episode, episode
	return &copied
}

func (opts seasonPackMatchOptions) apply(side namedRelease) namedRelease {
	if opts == (seasonPackMatchOptions{}) || side.release == nil {
		return side
	}
	release := *side.release
	if opts.skipRepackCompare {
		release.Other = stripSeasonPackRepackTags(release.Other)
	}
	if opts.simplifyHDRCompare {
		release.HDR = simplifySeasonPackHDRTags(release.HDR)
	}
	if opts.simplifyWEBCompare {
		simplifySeasonPackWEBSource(&release)
	}
	if opts.skipYearCompare {
		release.Year, release.Month, release.Day = 0, 0, 0
	}
	side.release = &release
	return side
}

func stripSeasonPackRepackTags(values []string) []string {
	if len(values) == 0 {
		return nil
	}

	filtered := make([]string, 0, len(values))
	for _, value := range values {
		normalized := normalizeVariant(value)
		if normalized == "" || slices.ContainsFunc(variantTokens(normalized), func(token string) bool {
			return slices.Contains(nonPackVariantOverrides.other, token)
		}) {
			continue
		}
		filtered = append(filtered, value)
	}

	return filtered
}

func simplifySeasonPackHDRTags(values []string) []string {
	if len(values) == 0 {
		return nil
	}

	seen := make(map[string]struct{}, len(values))
	simplified := make([]string, 0, len(values))
	for _, value := range values {
		normalized := normalizeVariant(value)
		if normalized == "" {
			continue
		}
		if strings.Contains(normalized, "HDR") {
			normalized = "HDR"
		}
		if _, ok := seen[normalized]; ok {
			continue
		}
		seen[normalized] = struct{}{}
		simplified = append(simplified, normalized)
	}

	return simplified
}

func simplifySeasonPackWEBSource(release *rls.Release) {
	if release == nil {
		return
	}

	if normalizeSource(release.Source) == "WEBDL" {
		release.Source = "WEB"
	}
}

type seasonLookup struct {
	total      int
	titles     []string
	fromSonarr bool
}

func (s *Service) lookupSeasonPackEpisodeTotal(ctx context.Context, torrentName string, packRelease *rls.Release) seasonLookup {
	if s == nil || packRelease == nil || packRelease.Series <= 0 || torrentName == "" {
		return seasonLookup{}
	}

	var season seasonLookup
	if s.arrService != nil {
		result, err := s.arrService.LookupSeasonEpisodeTotal(ctx, torrentName, packRelease.Series)
		if err != nil {
			log.Trace().Err(err).Str("torrentName", torrentName).Int("season", packRelease.Series).
				Msg("season pack: failed to resolve Sonarr season total")
		} else if result != nil {
			season = seasonLookup{total: result.TotalEpisodes, titles: result.Titles, fromSonarr: true}
			if season.total > 0 {
				return season
			}
		}
	}

	metaSvc := s.getMetadataService(ctx)
	if metaSvc != nil {
		for _, showTitle := range seasonPackMetadataTitles(packRelease) {
			total, err := metaSvc.LookupEpisodeTotal(ctx, showTitle, packRelease.Series)
			if err != nil {
				log.Trace().Err(err).Str("torrentName", torrentName).Str("title", showTitle).Int("season", packRelease.Series).
					Msg("season pack: metadata provider lookup failed")
			} else if total > 0 {
				season.total = total
				return season
			}
		}
	}

	return season
}

func seasonPackMetadataTitles(packRelease *rls.Release) []string {
	titles := []string{strings.ReplaceAll(packRelease.Title, ".", " ")}
	if base := titleWithoutSeasonNumeral(packRelease); base != "" {
		titles = append(titles, strings.ReplaceAll(base, ".", " "))
	}
	return titles
}

func (s *Service) computeCoverage(ctx context.Context, prep *seasonPackPrep, lookup *heldLookup) (matches []seasonPackCoverage, matchedTitles map[int]map[string][]string, sourceFiltered bool, err error) {
	matchedTitles = map[int]map[string][]string{}
	torrentsOf := s.seasonPackTorrents(ctx, prep, lookup, nil)
	for _, inst := range prep.eligible {
		torrents, err := torrentsOf(inst.ID)
		if err != nil {
			return nil, nil, false, fmt.Errorf("load cached torrents for instance %d: %w", inst.ID, err)
		}

		matched, filtered := s.matchEpisodeTorrents(inst.ID, torrents, prep.packName, prep.packRelease, prep.packEpisodes, prep.settings, prep.aliasTitles)
		sourceFiltered = sourceFiltered || filtered
		if len(matched) == 0 {
			continue
		}

		match := seasonPackCoverage{instanceID: inst.ID, matched: len(matched)}
		if prep.totalEpisodes > 0 {
			match.total = prep.totalEpisodes
			match.coverage = float64(len(matched)) / float64(prep.totalEpisodes)
		}
		matches = append(matches, match)
		matchedTitles[inst.ID] = titlesByHash(matched)
	}

	return matches, matchedTitles, sourceFiltered, nil
}

func titlesByHash(matched map[episodeIdentity][]episodeMatch) map[string][]string {
	titles := map[string][]string{}
	for _, episodes := range matched {
		for _, episode := range episodes {
			if len(episode.titles) > 0 {
				titles[episode.torrentHash] = episode.titles
			}
		}
	}
	return titles
}

func (s *Service) matchEpisodeTorrents(
	instanceID int,
	torrents iter.Seq2[*qbt.Torrent, []string],
	packName string,
	packRelease *rls.Release,
	packEpisodes map[episodeIdentity]packEpisodeOrigin,
	settings *models.CrossSeedAutomationSettings,
	aliasTitles []string,
) (map[episodeIdentity][]episodeMatch, bool) {
	return s.matchEpisodesUnder(seasonPackPolicy(settings), instanceID, torrents, packName, packRelease, packEpisodes, settings, aliasTitles)
}

func (s *sourceReader) matchEpisodesUnder(
	policy matchPolicy,
	instanceID int,
	torrents iter.Seq2[*qbt.Torrent, []string],
	packName string,
	packRelease *rls.Release,
	packEpisodes map[episodeIdentity]packEpisodeOrigin,
	settings *models.CrossSeedAutomationSettings,
	aliasTitles []string,
) (candidates map[episodeIdentity][]episodeMatch, sourceFiltered bool) {
	candidates = make(map[episodeIdentity][]episodeMatch)
	m := s.matcher()

	logged := make(map[string]struct{})
	logFiltered := func(candidateName, reason string) *zerolog.Event {
		if reason == titleMismatchReason || reason == notInPackReason {
			return nil
		}
		key := candidateName + "\x00" + reason
		if _, seen := logged[key]; seen {
			return nil
		}
		logged[key] = struct{}{}
		return log.Trace().
			Str("pack", packRelease.Title).
			Int("season", packRelease.Series).
			Str("candidate", candidateName).
			Str("reason", reason)
	}

	policy.SkipSizeCheck = true
	packEpisodeReleases := make(map[int]*rls.Release)
	gate := s.sourceGate()
	webhookFilter := defaultsFor(triggerWebhook, settings).sourceFilter

	for torrent, alternateTitles := range torrents {
		answer := gate.check(instanceID, torrent, webhookFilter)
		outsideFilter := answer == sourceOutsideFilter
		if outsideFilter {
			if sourceFiltered || len(candidates) > 0 {
				continue
			}
			answer = gate.check(instanceID, torrent, sourceFilter{})
		}
		if answer.lasting() {
			continue
		}

		parsed := s.releaseCache.Parse(torrent.Name)
		isRange := releases.IsEpisodeRange(parsed)
		if !isTVEpisode(parsed) && !isRange {
			continue
		}

		resolved := parsed
		var origin packEpisodeOrigin
		id := episodeIdentity{series: parsed.Series, episode: parsed.Episode}
		if isRange {
			id = rangeEpisodeIdentity(parsed)
		}
		if packEpisodes != nil {
			localSeasonless := parsed.Series == 0
			targetID := id
			if localSeasonless && packRelease != nil && packRelease.Series > 0 {
				targetID.series = packRelease.Series
			}
			var inPack bool
			origin, inPack = packEpisodes[targetID]
			schemeOK := (localSeasonless && origin.absolute) || (!localSeasonless && origin.seasoned)
			if !inPack || !schemeOK {
				reason := packEpisodeRejectReason(inPack)
				pack := namedRelease{release: packRelease, rawName: packName}
				local := namedRelease{release: parsed, rawName: torrent.Name}
				if inPack && !m.titlesMatchInSourceSeason(pack, local, matchEvidence{SourceTitles: aliasTitles, CandidateTitles: alternateTitles}) {
					reason = titleMismatchReason
				}
				logFiltered(torrent.Name, reason).Msg("[CROSSSEED-MATCH] Release filtered")
				continue
			}
			id = targetID
			if localSeasonless && targetID.series != 0 {
				clone := *parsed
				clone.Series = targetID.series
				resolved = &clone
			}
		}

		local := resolved
		if isRange {
			local = asEpisode(resolved, id.episode)
		}
		packEpisode, ok := packEpisodeReleases[id.episode]
		if !ok {
			packEpisode = asEpisode(packRelease, id.episode)
			packEpisodeReleases[id.episode] = packEpisode
		}
		evidence := matchEvidence{SourceTitles: alternateTitles, CandidateTitles: aliasTitles}
		if origin.file.Size > 0 {
			evidence.SourceSize, evidence.CandidateSize = torrent.Size, origin.file.Size
		}
		verdict := m.matchVerdict(namedRelease{release: local, rawName: torrent.Name}, namedRelease{release: packEpisode, rawName: packName}, evidence, policy)
		if !verdict.Matched {
			logFiltered(torrent.Name, verdict.RejectReason).Msg("[CROSSSEED-MATCH] Release filtered")
			continue
		}

		if answer != sourcePass {
			logFiltered(torrent.Name, "source not settled").
				Float64("progress", torrent.Progress).
				Str("state", string(torrent.State)).
				Msg("[CROSSSEED-MATCH] Release filtered")
			continue
		}
		if outsideFilter {
			sourceFiltered = true
			continue
		}

		candidates[id] = append(candidates[id], episodeMatch{
			torrentHash: torrent.Hash,
			contentPath: torrent.ContentPath,
			category:    torrent.Category,
			name:        torrent.Name,
			release:     resolved,
			titles:      alternateTitles,
		})
	}

	return candidates, sourceFiltered
}

func (s *Service) resolveSeasonPackLocalFilesForCandidates(
	ctx context.Context,
	d fsops.PathDialect,
	instanceID int,
	candidates map[episodeIdentity][]episodeMatch,
	packFiles qbt.TorrentFiles,
	packRelease *rls.Release,
	packName string,
	settings *models.CrossSeedAutomationSettings,
	aliasTitles []string,
	rejected map[string]string,
) (map[episodeIdentity]episodeMatch, map[episodeIdentity]seasonPackLocalFile, error) {
	hashes := make([]string, 0)
	seenHashes := make(map[string]struct{})
	for _, episodeCandidates := range candidates {
		for _, candidate := range episodeCandidates {
			if candidate.torrentHash == "" {
				continue
			}
			if _, seen := seenHashes[candidate.torrentHash]; seen {
				continue
			}
			seenHashes[candidate.torrentHash] = struct{}{}
			hashes = append(hashes, candidate.torrentHash)
		}
	}

	filesByHash, err := s.syncManager.GetTorrentFilesBatch(ctx, instanceID, hashes, qbittorrent.FileListRead{})
	if err != nil {
		return nil, nil, fmt.Errorf("load matched episode files: %w", err)
	}

	m := s.matcher()
	expected := m.seasonPackExpectedFiles(packFiles, packRelease)
	selected := make(map[episodeIdentity]episodeMatch, len(candidates))
	localFiles := make(map[episodeIdentity]seasonPackLocalFile, len(candidates))
	ids := sortedEpisodeCandidateIDs(candidates)

	for _, id := range ids {
		expectedFile, ok := expected[id]
		if !ok {
			continue
		}

		var lastErr error
		reject := func(candidate episodeMatch, reason string) {
			if rejected != nil {
				rejected[candidate.torrentHash] = reason
			}
		}
		for _, candidate := range candidates[id] {
			files, ok := filesByHash[candidate.torrentHash]
			if !ok || len(files) == 0 {
				reject(candidate, "file_list_unavailable")
				lastErr = fmt.Errorf("%w: no file list for torrent %s", errLayoutMismatch, candidate.torrentHash)
				continue
			}

			localFile, err := m.resolveSeasonPackLocalFileCandidate(d, id, candidate, files)
			if err != nil {
				reject(candidate, "episode_file_invalid")
				lastErr = err
				continue
			}
			if localFile.size != expectedFile.file.Size {
				reject(candidate, "size_mismatch")
				lastErr = fmt.Errorf("%w: file size mismatch for %s: pack declares %d bytes, local file is %d bytes", errLayoutMismatch, expectedFile.file.Name, expectedFile.file.Size, localFile.size)
				continue
			}
			localFile.fixTag = FixTagsOf(localFile.release, candidate.release) != FixTagsOf(expectedFile.release, packRelease)
			if !candidate.manual {
				local, pack := namedRelease{release: localFile.release, rawName: candidate.name}, namedRelease{release: expectedFile.release, rawName: packName}
				verdict := m.matchVerdict(
					local,
					pack,
					matchEvidence{
						SourceFiles:     qbt.TorrentFiles{{Name: localFile.sourcePath, Size: localFile.size}},
						CandidateFiles:  qbt.TorrentFiles{expectedFile.file},
						SourceTitles:    candidate.titles,
						CandidateTitles: aliasTitles,
					},
					seasonPackPolicy(settings),
				)
				if !verdict.Matched {
					reject(candidate, "release_mismatch")
					lastErr = fmt.Errorf("%w: release mismatch for %s: %s", errLayoutMismatch, expectedFile.file.Name, verdict.RejectReason)
					continue
				}
				localFile.fixTag = localFile.fixTag || m.pairCrossesFixTag(local, pack)
			}

			localFile.packFile = expectedFile.file.Name
			delete(rejected, candidate.torrentHash)
			selected[id] = candidate
			localFiles[id] = localFile
			break
		}

		if _, ok := selected[id]; !ok {
			log.Debug().
				Err(lastErr).
				Int("season", id.series).
				Int("episode", id.episode).
				Msg("[SEASONPACK] no local file validated; episode demoted to missing")
		}
	}

	return selected, localFiles, nil
}

type seasonPackExpectedFile struct {
	file    qbt.TorrentFile
	release *rls.Release
}

func (m matcher) seasonPackExpectedFiles(
	packFiles qbt.TorrentFiles,
	packRelease *rls.Release,
) map[episodeIdentity]seasonPackExpectedFile {
	expected := make(map[episodeIdentity]seasonPackExpectedFile)
	for _, file := range packFiles {
		release, _, ok := m.parseSeasonPackEpisodePayload(file.Name, packRelease)
		if !ok {
			continue
		}
		expected[episodeIdentity{series: release.Series, episode: release.Episode}] = seasonPackExpectedFile{
			file:    file,
			release: release,
		}
	}
	return expected
}

func sortedEpisodeCandidateIDs(candidates map[episodeIdentity][]episodeMatch) []episodeIdentity {
	ids := make([]episodeIdentity, 0, len(candidates))
	for id := range candidates {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool {
		if ids[i].series != ids[j].series {
			return ids[i].series < ids[j].series
		}
		return ids[i].episode < ids[j].episode
	})
	return ids
}

func (m matcher) resolveSeasonPackLocalFileCandidate(
	d fsops.PathDialect,
	id episodeIdentity,
	episode episodeMatch,
	files qbt.TorrentFiles,
) (seasonPackLocalFile, error) {
	var matchedFileSize int64
	var matchedRelease *rls.Release
	matchedSourcePath := ""
	matchCount := 0
	playableCount := 0

	for i := range files {
		file := &files[i]
		if releases.IsVideoExtension(strings.ToLower(path.Ext(file.Name))) && !shouldIgnoreFile(file.Name, m.normalizer()) {
			playableCount++
		}
		parsed, _, ok := m.parseSeasonPackEpisodePayload(file.Name, episode.release)
		if !ok {
			continue
		}
		if parsed.Series != id.series || parsed.Episode != id.episode {
			continue
		}

		matchCount++
		matchedFileSize = file.Size
		matchedRelease = parsed
		matchedSourcePath = resolveSeasonPackSourcePath(d, episode.contentPath, files, file.Name)
	}

	if matchCount != 1 || matchedRelease == nil || matchedSourcePath == "" || (episode.manual && playableCount != 1) {
		return seasonPackLocalFile{}, fmt.Errorf("%w: expected exactly one playable episode file in torrent %s", errLayoutMismatch, episode.torrentHash)
	}

	return seasonPackLocalFile{
		sourcePath: matchedSourcePath,
		size:       matchedFileSize,
		release:    matchedRelease,
	}, nil
}

func resolveSeasonPackSourcePath(d fsops.PathDialect, contentPath string, files qbt.TorrentFiles, fileName string) string {
	rootDir := resolveRootlessContentDir(&qbt.Torrent{ContentPath: contentPath}, files)
	if rootDir == "" {
		return ""
	}

	relativePath := strings.ReplaceAll(fileName, "\\", "/")
	if commonRoot := detectCommonRoot(files); commonRoot != "" && filepath.Base(normalizePath(rootDir)) == commonRoot {
		if trimmed, found := strings.CutPrefix(relativePath, commonRoot+"/"); found {
			relativePath = trimmed
		}
	}

	candidatePath, ok := safeSeasonPackJoin(d, rootDir, relativePath)
	if !ok {
		return ""
	}
	return candidatePath
}

func hasUnsafeSeasonPackPendingFiles(
	info *metainfo.Info,
	materializedPaths map[string]struct{},
) (bool, PieceBoundarySafetyResult) {
	return HasUnsafeIgnoredExtras(info, func(path string) bool {
		_, ok := materializedPaths[path]
		return !ok
	})
}

func firstMatchedEpisodeCategory(episodes map[episodeIdentity]episodeMatch) string {
	ids := make([]episodeIdentity, 0, len(episodes))
	for id := range episodes {
		ids = append(ids, id)
	}

	sort.Slice(ids, func(i, j int) bool {
		if ids[i].series != ids[j].series {
			return ids[i].series < ids[j].series
		}
		return ids[i].episode < ids[j].episode
	})

	for _, id := range ids {
		if category := strings.TrimSpace(episodes[id].category); category != "" {
			return category
		}
	}

	return ""
}

func (m matcher) buildSeasonPackPlan(d fsops.PathDialect, packFiles qbt.TorrentFiles, localFiles map[episodeIdentity]seasonPackLocalFile) (*seasonPackPlanBuild, error) {
	build := &seasonPackPlanBuild{
		materializedPaths: make(map[string]struct{}, len(packFiles)),
		totalFiles:        len(packFiles),
	}

	verified := make(map[string]seasonPackLocalFile, len(localFiles))
	for _, localFile := range localFiles {
		verified[localFile.packFile] = localFile
	}
	for _, pf := range packFiles {
		build.totalBytes += pf.Size

		localFile, ok := verified[pf.Name]
		if !ok {
			continue
		}
		if err := hardlinktree.ValidateRelativePath(d, pf.Name); err != nil {
			return nil, fmt.Errorf("%w: invalid pack target path %q: %w", errLayoutMismatch, pf.Name, err)
		}
		build.links = append(build.links, linktree.Link{TorrentPath: pf.Name, SourcePath: localFile.sourcePath})
		build.materializedPaths[pf.Name] = struct{}{}
		build.linkedBytes += pf.Size
		build.fixTag = build.fixTag || localFile.fixTag
	}

	if len(build.links) == 0 {
		return nil, fmt.Errorf("%w: no pack files could be mapped to local episodes", errLayoutMismatch)
	}
	slices.SortFunc(build.links, func(a, b linktree.Link) int { return cmp.Compare(a.TorrentPath, b.TorrentPath) })
	return build, nil
}

func safeSeasonPackJoin(d fsops.PathDialect, rootDir, relativePath string) (string, bool) {
	slashPath := strings.ReplaceAll(relativePath, "\\", "/")
	if strings.HasPrefix(slashPath, "/") {
		return "", false
	}

	cleanedPath := d.Clean(d.FromSlash(slashPath))
	if cleanedPath == "." ||
		d.IsAbs(cleanedPath) ||
		isWindowsDriveAbs(d.ToSlash(cleanedPath)) ||
		cleanedPath == ".." ||
		strings.HasPrefix(cleanedPath, ".."+d.Separator()) {
		return "", false
	}

	candidatePath := d.Join(rootDir, cleanedPath)
	relativeToRoot, err := d.Rel(rootDir, candidatePath)
	if err != nil {
		return "", false
	}
	if relativeToRoot == ".." ||
		strings.HasPrefix(relativeToRoot, ".."+d.Separator()) ||
		d.IsAbs(relativeToRoot) ||
		isWindowsDriveAbs(d.ToSlash(relativeToRoot)) {
		return "", false
	}

	return candidatePath, true
}

func selectWinner(matches []seasonPackCoverage, threshold float64) *seasonPackCoverage {
	var best *seasonPackCoverage

	for i := range matches {
		m := &matches[i]
		if m.coverage < threshold {
			continue
		}
		if best == nil || isBetterMatch(m, best) {
			best = m
		}
	}

	return best
}

func isBetterMatch(a, b *seasonPackCoverage) bool {
	if a.coverage != b.coverage {
		return a.coverage > b.coverage
	}
	if a.matched != b.matched {
		return a.matched > b.matched
	}
	return a.instanceID < b.instanceID
}

func determineLinkMode(instances []*models.Instance, instanceID int) string {
	for _, inst := range instances {
		if inst.ID == instanceID {
			if inst.UseReflinks {
				return "reflink"
			}
			return "hardlink"
		}
	}
	return ""
}

func primaryTorrentHash(meta TorrentMetadata) infohash.Hash {
	if meta.Info != nil && !meta.Info.HasV1() && !meta.HashV2.IsZero() {
		return meta.HashV2
	}
	return meta.HashV1
}

func collectHashes(meta TorrentMetadata) []infohash.Hash {
	var hashes []infohash.Hash
	if !meta.HashV1.IsZero() {
		hashes = append(hashes, meta.HashV1)
	}
	if !meta.HashV2.IsZero() {
		hashes = append(hashes, meta.HashV2)
	}
	return hashes
}

func buildCheckResponse(
	passing []seasonPackCoverage,
	allMatches []seasonPackCoverage,
	totalEpisodes int,
	threshold float64,
	sourceFiltered bool,
) *seasonPackCheckResult {
	if len(passing) > 0 {
		return &seasonPackCheckResult{
			ready:   true,
			message: fmt.Sprintf("%d instance(s) meet %.0f%% coverage threshold", len(passing), threshold*100),
			matches: allMatches,
			best:    *selectWinner(passing, threshold),
		}
	}

	if len(allMatches) > 0 {
		best := allMatches[0]
		for i := range allMatches[1:] {
			if isBetterMatch(&allMatches[i+1], &best) {
				best = allMatches[i+1]
			}
		}
		return &seasonPackCheckResult{
			reason:  "below_threshold",
			message: fmt.Sprintf("best coverage %.0f%% on instance %d (%d/%d episodes)", best.coverage*100, best.instanceID, best.matched, totalEpisodes),
			matches: allMatches,
			best:    best,
		}
	}

	return noMatchesResult(sourceFiltered)
}

func checkRun(torrentName string, resp *seasonPackCheckResult, totalEpisodes int) *models.SeasonPackRun {
	run := &models.SeasonPackRun{
		TorrentName:   torrentName,
		Phase:         "check",
		TotalEpisodes: totalEpisodes,
	}

	if resp.ready {
		run.Status = "ready"
		run.MatchedEpisodes = resp.best.matched
		run.Coverage = resp.best.coverage
		run.InstanceID = new(resp.best.instanceID)
	} else {
		run.Status = "skipped"
		run.Reason = resp.reason
		run.Message = resp.message
	}
	return run
}

func checkRunNoThreshold(torrentName string, matchedEpisodes, instanceID int) *models.SeasonPackRun {
	run := &models.SeasonPackRun{
		TorrentName:     torrentName,
		Phase:           "check",
		Status:          "ready_no_threshold",
		Reason:          "no_episode_total",
		MatchedEpisodes: matchedEpisodes,
	}
	if instanceID > 0 {
		run.InstanceID = &instanceID
	}
	return run
}

func (s *Service) recordApplyRun(
	ctx context.Context,
	torrentName string,
	outcome packoutcome.Outcome,
	message string,
	instanceID, addedInstanceID, matchedEpisodes, totalEpisodes int,
	coverage float64,
	linkMode string,
) {
	run := &models.SeasonPackRun{
		TorrentName:     torrentName,
		Phase:           "apply",
		Status:          string(outcome.RunStatus()),
		Reason:          outcome.Code(),
		Message:         message,
		MatchedEpisodes: matchedEpisodes,
		TotalEpisodes:   totalEpisodes,
		Coverage:        coverage,
		LinkMode:        linkMode,
	}

	if instanceID > 0 {
		run.InstanceID = &instanceID
	}
	if addedInstanceID > 0 {
		run.AddedInstanceID = &addedInstanceID
	}
	saveSeasonPackRun(ctx, s.seasonPackRunStore, run)
}
