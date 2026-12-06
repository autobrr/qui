// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/activity"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/pkg/infohash"
	"github.com/autobrr/qui/pkg/redact"
)

type automationInstanceSnapshot struct {
	instance *models.Instance
	torrents []*qbt.Torrent
}

type automationSnapshots struct {
	instances map[int]*automationInstanceSnapshot
}

type automationContext struct {
	snapshots      *automationSnapshots
	candidateCache map[string]*FindCandidatesResponse
}

type AutomationRunOptions struct {
	RequestedBy string
	Mode        models.CrossSeedRunMode
	DryRun      bool
}

func (s *Service) ensureIndexersConfigured(ctx context.Context) error {
	indexers, err := s.jackettService.GetEnabledIndexersInfo(ctx)
	if err != nil {
		return fmt.Errorf("failed to load enabled torznab indexers: %w", err)
	}
	if len(indexers) == 0 {
		return ErrNoIndexersConfigured
	}
	return nil
}

type AutomationStatus struct {
	Settings  *models.CrossSeedAutomationSettings `json:"settings"`
	LastRun   *models.CrossSeedRun                `json:"lastRun,omitempty"`
	NextRunAt *time.Time                          `json:"nextRunAt,omitempty"`
	Running   bool                                `json:"running"`
}

func (s *Service) StartAutomation(ctx context.Context) {
	s.automationMu.Lock()
	defer s.automationMu.Unlock()

	if s.automationStore == nil {
		log.Warn().Msg("Cross-seed automation disabled: missing store")
		return
	}

	if s.automationCancel != nil {
		return
	}

	loopCtx, cancel := context.WithCancel(ctx)
	s.automationCancel = cancel

	go s.libraryScheduleLoop(loopCtx)
	go s.automationLoop(loopCtx)
}

func (s *Service) StopAutomation() {
	s.automationMu.Lock()
	cancel := s.automationCancel
	s.automationCancel = nil
	s.automationMu.Unlock()

	if cancel != nil {
		cancel()
	}
}

func (s *Service) CancelAutomationRun() bool {
	if !s.runActive.Load() {
		return false
	}

	s.automationMu.Lock()
	cancel := s.runCancel
	s.automationMu.Unlock()

	if cancel != nil {
		cancel()
		return true
	}
	return false
}

func (s *Service) RunAutomation(ctx context.Context, opts AutomationRunOptions) (*models.CrossSeedRun, error) {
	if s.automationStore == nil {
		return nil, errors.New("cross-seed automation not configured")
	}

	if !s.runActive.CompareAndSwap(false, true) {
		return nil, ErrAutomationRunning
	}

	runCtx, cancel := context.WithCancel(ctx)
	s.automationMu.Lock()
	s.runCancel = cancel
	s.automationMu.Unlock()

	s.activityPublisher.Publish(activity.Event{Kind: activity.KindCrossSeedStatus})

	defer func() {
		s.automationMu.Lock()
		s.runCancel = nil
		s.automationMu.Unlock()
		cancel()
		s.runActive.Store(false)

		s.activityPublisher.Publish(activity.Event{Kind: activity.KindCrossSeedStatus})
	}()

	settings, err := s.GetAutomationSettings(ctx)
	if err != nil {
		return nil, err
	}
	if settings == nil {
		settings = models.DefaultCrossSeedAutomationSettings()
	}

	if err := s.ensureIndexersConfigured(ctx); err != nil {
		return nil, err
	}

	if len(settings.TargetInstanceIDs) == 0 {
		return nil, ErrNoTargetInstancesConfigured
	}

	if opts.Mode == "" {
		opts.Mode = models.CrossSeedRunModeManual
	}
	if opts.RequestedBy == "" {
		if opts.Mode == models.CrossSeedRunModeAuto {
			opts.RequestedBy = "scheduler"
		} else {
			opts.RequestedBy = "manual"
		}
	}

	if opts.Mode != models.CrossSeedRunModeAuto {
		intervalMinutes := settings.RunIntervalMinutes
		if intervalMinutes <= 0 {
			intervalMinutes = 120
		}
		cooldown := max(time.Duration(intervalMinutes)*time.Minute, 30*time.Minute)

		lastRun, err := s.automationStore.GetLatestRun(ctx)
		if err != nil {
			return nil, fmt.Errorf("load latest automation run metadata: %w", err)
		}
		if lastRun != nil {
			nextAllowed := lastRun.StartedAt.Add(cooldown)
			now := time.Now()
			if now.Before(nextAllowed) {
				remaining := max(time.Until(nextAllowed), time.Second)
				remaining = remaining.Round(time.Second)
				return nil, fmt.Errorf("%w: manual runs limited to one every %d minutes. Try again in %s (after %s)",
					ErrAutomationCooldownActive,
					int(cooldown.Minutes()),
					remaining.String(),
					nextAllowed.UTC().Format(time.RFC3339))
			}
		}
	}

	if opts.Mode == models.CrossSeedRunModeAuto && !settings.Enabled {
		return nil, errors.New("cross-seed automation disabled")
	}

	run := &models.CrossSeedRun{
		TriggeredBy: opts.RequestedBy,
		Mode:        opts.Mode,
		Status:      models.CrossSeedRunStatusRunning,
		StartedAt:   time.Now().UTC(),
		DryRun:      opts.DryRun,
	}

	storedRun, err := s.automationStore.CreateRun(ctx, run)
	if err != nil {
		return nil, err
	}
	s.activityPublisher.Publish(activity.Event{Kind: activity.KindCrossSeedStatus})

	finalRun, execErr := s.executeAutomationRun(runCtx, storedRun, settings, opts)
	if execErr != nil {
		return finalRun, execErr
	}

	return finalRun, nil
}

func (s *Service) updateAutomationRunWithRetry(ctx context.Context, run *models.CrossSeedRun) (*models.CrossSeedRun, error) {
	const maxRetries = 3
	var lastErr error

	for attempt := range maxRetries {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return run, ctx.Err()
			case <-time.After(time.Duration(attempt) * 100 * time.Millisecond):
			}
		}

		updated, err := s.automationStore.UpdateRun(ctx, run)
		if err == nil {
			return updated, nil
		}

		lastErr = err
		log.Warn().Err(err).Int("attempt", attempt+1).Int64("runID", run.ID).Msg("Failed to update automation run, retrying")
	}

	log.Error().Err(lastErr).Int64("runID", run.ID).Msg("Failed to update automation run after retries")
	return run, lastErr
}

func (s *Service) GetAutomationStatus(ctx context.Context) (*AutomationStatus, error) {
	settings, err := s.GetAutomationSettings(ctx)
	if err != nil {
		return nil, err
	}

	status := &AutomationStatus{
		Settings: settings,
		Running:  s.runActive.Load(),
	}

	if s.automationStore != nil {
		lastRun, err := s.automationStore.GetLatestRun(ctx)
		if err != nil {
			return nil, fmt.Errorf("load latest automation run: %w", err)
		}

		if lastRun != nil && lastRun.Status == models.CrossSeedRunStatusRunning && !s.runActive.Load() {
			if time.Since(lastRun.StartedAt) > 5*time.Minute {
				lastRun.Status = models.CrossSeedRunStatusFailed
				msg := "automation run timed out (stuck for >5 minutes)"
				lastRun.ErrorMessage = &msg
				completed := time.Now().UTC()
				lastRun.CompletedAt = &completed
				if updated, updateErr := s.automationStore.UpdateRun(ctx, lastRun); updateErr != nil {
					log.Warn().Err(updateErr).Int64("runID", lastRun.ID).Msg("failed to update stuck automation run")
				} else {
					lastRun = updated
				}
			}
		}

		status.LastRun = lastRun

		delay, shouldRun := s.computeNextRunDelay(ctx, settings)
		if shouldRun {
			now := time.Now().UTC()
			status.NextRunAt = &now
		} else {
			next := time.Now().Add(delay)
			status.NextRunAt = &next
		}
	}

	return status, nil
}

type AutomationRun struct {
	*models.CrossSeedRun
	Counts       runhistory.ClassCounts  `json:"counts"`
	ReasonCounts runhistory.ReasonCounts `json:"reasonCounts"`
}

type AutomationRunSummary struct {
	LastRun     *AutomationRun `json:"lastRun"`
	Added7Days  int            `json:"added7Days"`
	Failed7Days int            `json:"failed7Days"`
}

type AutomationRunList struct {
	Runs         []AutomationRun                 `json:"runs"`
	FilterCounts models.CrossSeedRunFilterCounts `json:"filterCounts"`
	Summary      AutomationRunSummary            `json:"summary"`
	HasOlder     bool                            `json:"hasOlder"`
}

func (s *Service) ListAutomationRuns(ctx context.Context, filter models.CrossSeedRunFilter, limit, offset int) (*AutomationRunList, error) {
	list := &AutomationRunList{Runs: []AutomationRun{}}
	if s.automationStore == nil {
		return list, nil
	}
	runs, err := s.automationStore.ListRuns(ctx, filter, limit, offset)
	if err != nil {
		return nil, fmt.Errorf("list automation runs: %w", err)
	}
	if list.FilterCounts, err = s.automationStore.CountRuns(ctx); err != nil {
		return nil, fmt.Errorf("count automation runs: %w", err)
	}
	if list.Summary.Added7Days, list.Summary.Failed7Days, err = s.automationStore.RunTotalsSince(ctx, time.Now().Add(-runhistory.KeepFor)); err != nil {
		return nil, fmt.Errorf("sum automation runs: %w", err)
	}
	latest, err := s.automationStore.ListRuns(ctx, models.CrossSeedRunFilterAll, 1, 0)
	if err != nil {
		return nil, fmt.Errorf("load latest automation run: %w", err)
	}

	ids := make([]int64, 0, len(runs)+len(latest))
	for _, run := range slices.Concat(runs, latest) {
		ids = append(ids, run.ID)
	}
	counts, err := s.runHistory.RunCounts(ctx, runhistory.RSS, ids)
	if err != nil {
		return nil, fmt.Errorf("count automation run results: %w", err)
	}
	withCounts := func(run *models.CrossSeedRun) AutomationRun {
		if !run.ResultsKept {
			return AutomationRun{CrossSeedRun: run, Counts: runhistory.ClassCounts{Added: run.CrossSeedsAdded, Failed: run.CandidatesFailed, Skipped: run.CandidatesSkipped}, ReasonCounts: runhistory.ReasonCounts{}}
		}
		return AutomationRun{CrossSeedRun: run, Counts: counts[run.ID].Classes, ReasonCounts: counts[run.ID].Reasons}
	}
	for _, run := range runs {
		list.Runs = append(list.Runs, withCounts(run))
	}
	if len(latest) > 0 {
		lastRun := withCounts(latest[0])
		list.Summary.LastRun = &lastRun
	}

	total := list.FilterCounts.All
	switch filter {
	case models.CrossSeedRunFilterAdded:
		total = list.FilterCounts.Added
	case models.CrossSeedRunFilterFailed:
		total = list.FilterCounts.Failed
	case models.CrossSeedRunFilterAll:
	}
	list.HasOlder = max(offset, 0)+len(runs) < total
	return list, nil
}

func (s *Service) AutomationRunResults(ctx context.Context, runID int64, query runhistory.Query) (*runhistory.Page, error) {
	if s.automationStore == nil {
		return nil, ErrAutomationRunNotFound
	}
	run, err := s.automationStore.GetRun(ctx, runID)
	if err != nil {
		return nil, fmt.Errorf("load automation run: %w", err)
	}
	if run == nil {
		return nil, ErrAutomationRunNotFound
	}
	page, err := s.runHistory.Results(ctx, runhistory.RSS, run.ID, run.ResultsKept, query)
	if err != nil {
		return nil, fmt.Errorf("read automation run results: %w", err)
	}
	return page, nil
}

func (s *Service) automationLoop(ctx context.Context) {
	log.Debug().Msg("Starting cross-seed automation loop")
	defer log.Debug().Msg("Cross-seed automation loop stopped")

	timer := time.NewTimer(time.Minute)
	if !timer.Stop() {
		<-timer.C
	}

	for {
		if ctx.Err() != nil {
			return
		}

		settings, err := s.GetAutomationSettings(ctx)
		if err != nil {
			log.Warn().Err(err).Msg("Failed to load cross-seed automation settings")
			s.waitTimer(ctx, timer, time.Minute)
			continue
		}

		nextDelay, shouldRun := s.computeNextRunDelay(ctx, settings)
		if shouldRun {
			if _, err := s.RunAutomation(ctx, AutomationRunOptions{
				RequestedBy: "scheduler",
				Mode:        models.CrossSeedRunModeAuto,
			}); err != nil {
				if errors.Is(err, ErrAutomationRunning) {
					select {
					case <-ctx.Done():
						return
					case <-time.After(150 * time.Millisecond):
					}
				} else if errors.Is(err, ErrNoIndexersConfigured) {
					log.Info().Msg("Skipping cross-seed automation run: no Torznab indexers configured")
					s.waitTimer(ctx, timer, 5*time.Minute)
				} else if errors.Is(err, ErrNoTargetInstancesConfigured) {
					log.Info().Msg("Skipping cross-seed automation run: no target instances configured")
					s.waitTimer(ctx, timer, 5*time.Minute)
				} else if errors.Is(err, context.Canceled) {
					log.Debug().Msg("Cross-seed automation run canceled (context canceled)")
				} else {
					log.Warn().Err(err).Msg("Cross-seed automation run failed")
					s.waitTimer(ctx, timer, time.Minute)
				}
			}
			continue
		}

		s.waitTimer(ctx, timer, nextDelay)
	}
}

func (s *Service) waitTimer(ctx context.Context, timer *time.Timer, delay time.Duration) {
	if delay <= 0 {
		delay = time.Second
	}
	if delay > 24*time.Hour {
		delay = 24 * time.Hour
	}

	if !timer.Stop() {
		select {
		case <-timer.C:
		default:
		}
	}

	timer.Reset(delay)

	select {
	case <-ctx.Done():
	case <-timer.C:
	case <-s.automationWake:
	}
}

func (s *Service) computeNextRunDelay(ctx context.Context, settings *models.CrossSeedAutomationSettings) (time.Duration, bool) {
	if settings == nil || !settings.Enabled {
		return 5 * time.Minute, false
	}

	if s.automationStore == nil {
		return time.Hour, false
	}

	intervalMinutes := settings.RunIntervalMinutes
	if intervalMinutes <= 0 {
		intervalMinutes = 120
	}
	interval := max(time.Duration(intervalMinutes)*time.Minute, 30*time.Minute)

	lastRun, err := s.automationStore.GetLatestRun(ctx)
	if err != nil {
		log.Warn().Err(err).Msg("Failed to get latest cross-seed run metadata")
		return time.Minute, false
	}

	if lastRun == nil {
		return 0, true
	}

	elapsed := time.Since(lastRun.StartedAt)
	if elapsed >= interval {
		return 0, true
	}

	remaining := max(interval-elapsed, time.Second)

	return remaining, false
}

func (s *Service) signalAutomationWake() {
	select {
	case s.automationWake <- struct{}{}:
	default:
	}
}

func (s *Service) executeAutomationRun(ctx context.Context, run *models.CrossSeedRun, settings *models.CrossSeedAutomationSettings, opts AutomationRunOptions) (*models.CrossSeedRun, error) {
	ctx = withRouteRun(ctx)
	if settings == nil {
		settings = models.DefaultCrossSeedAutomationSettings()
	}
	var runErr error
	feed := &rssRun{CrossSeedRun: run}
	defer func() {
		s.notifyAutomationRun(context.WithoutCancel(ctx), run, feed.Results, runErr)
	}()
	runID := run.ID
	var checked atomic.Int64
	recorder := s.runHistory.Record(runhistory.RSS, runID).WithRowFacts(func(ctx context.Context, saved runhistory.ClassCounts) error {
		return s.automationStore.SaveRunProgress(ctx, runID, int(checked.Load()), saved.Added, saved.Failed+saved.Stranded)
	})
	defer recorder.Close(context.WithoutCancel(ctx))

	searchCtx := jackett.WithSearchPriority(ctx, jackett.RateLimitPriorityRSS)

	var searchResp *jackett.SearchResponse
	respCh := make(chan *jackett.SearchResponse, 1)
	errCh := make(chan error, 1)

	resolvedIndexerIDs, resolveErr := s.resolveTorznabIndexerIDs(ctx, settings.TargetIndexerIDs) //nolint:forbidigo // RSS automation expands an empty list without the Search scope
	if resolveErr != nil {
		msg := resolveErr.Error()
		run.ErrorMessage = &msg
		run.Status = models.CrossSeedRunStatusFailed
		completed := time.Now().UTC()
		run.CompletedAt = &completed
		if updated, updateErr := s.updateAutomationRunWithRetry(ctx, run); updateErr == nil {
			run = updated
		}
		return run, resolveErr
	}
	if len(resolvedIndexerIDs) == 0 {
		msg := "no enabled Torznab indexers configured"
		run.ErrorMessage = &msg
		run.Status = models.CrossSeedRunStatusFailed
		completed := time.Now().UTC()
		run.CompletedAt = &completed
		if updated, updateErr := s.updateAutomationRunWithRetry(ctx, run); updateErr == nil {
			run = updated
		}
		return run, ErrNoIndexersConfigured
	}

	err := s.jackettService.Recent(searchCtx, rssFeedPageSize, 0, resolvedIndexerIDs, func(resp *jackett.SearchResponse, err error) {
		if err != nil {
			errCh <- err
		} else {
			respCh <- resp
		}
	})
	if err != nil {
		msg := err.Error()
		run.ErrorMessage = &msg
		run.Status = models.CrossSeedRunStatusFailed
		completed := time.Now().UTC()
		run.CompletedAt = &completed
		if updated, updateErr := s.updateAutomationRunWithRetry(ctx, run); updateErr == nil {
			run = updated
		}
		runErr = err
		return run, err
	}

	select {
	case searchResp = <-respCh:
	case err := <-errCh:
		msg := err.Error()
		run.ErrorMessage = &msg
		run.Status = models.CrossSeedRunStatusFailed
		completed := time.Now().UTC()
		run.CompletedAt = &completed
		if updated, updateErr := s.updateAutomationRunWithRetry(ctx, run); updateErr == nil {
			run = updated
		}
		runErr = err
		return run, err
	case <-time.After(10 * time.Minute):
		msg := "Recent search timed out"
		run.ErrorMessage = &msg
		run.Status = models.CrossSeedRunStatusFailed
		completed := time.Now().UTC()
		run.CompletedAt = &completed
		if updated, updateErr := s.updateAutomationRunWithRetry(ctx, run); updateErr == nil {
			run = updated
		}
		timeoutErr := errors.New("recent search timed out")
		runErr = timeoutErr
		return run, timeoutErr
	case <-ctx.Done():
		msg := "canceled by user"
		run.ErrorMessage = &msg
		run.Status = models.CrossSeedRunStatusFailed
		completed := time.Now().UTC()
		run.CompletedAt = &completed
		if updated, updateErr := s.updateAutomationRunWithRetry(context.WithoutCancel(ctx), run); updateErr == nil {
			run = updated
		}
		runErr = ctx.Err()
		return run, ctx.Err()
	}

	feedPageCap := rssFeedMaxPages
	if runs, listErr := s.automationStore.ListRuns(ctx, models.CrossSeedRunFilterAll, 2, 0); listErr != nil || len(runs) <= 1 {
		feedPageCap = 1
	}
	s.pageAutomationFeed(searchCtx, searchResp, feedPageCap)

	indexerInfo, err := s.jackettService.GetEnabledIndexersInfo(ctx)
	if err != nil {
		log.Warn().Err(err).Msg("Failed to fetch indexer info, will use fallback lookups")
		indexerInfo = make(map[int]jackett.EnabledIndexerInfo)
	}

	autoCtx := &automationContext{
		snapshots:      s.buildAutomationSnapshots(ctx, settings.TargetInstanceIDs, settings),
		candidateCache: make(map[string]*FindCandidatesResponse),
	}

	log.Debug().
		Int("feedItems", len(searchResp.Results)).
		Bool("contextCancelled", ctx.Err() != nil).
		Msg("[RSS] Starting feed item processing")

	processed := 0
	feed.CrossSeedRun = run
	saved := 0
	for _, result := range searchResp.Results {
		if ctx.Err() != nil {
			runErr = ctx.Err()
			break
		}

		if strings.TrimSpace(result.GUID) == "" || result.IndexerID == 0 {
			continue
		}

		alreadyHandled, lastStatus, err := s.automationStore.HasProcessedFeedItem(ctx, result.GUID, result.IndexerID)
		if err != nil {
			log.Warn().Err(err).Str("guid", redact.URLString(result.GUID)).Msg("Failed to check feed item cache")
		}

		run.TotalFeedItems++
		checked.Store(int64(run.TotalFeedItems))
		recorder.Progressed(ctx)

		if alreadyHandled && lastStatus == models.CrossSeedFeedItemStatusProcessed {
			s.markFeedItem(ctx, result, lastStatus, lastStatus, nil)
			continue
		}

		status, infoHash, procErr := s.processAutomationCandidate(ctx, feed, settings, autoCtx, result, opts, indexerInfo)
		recorder.Add(ctx, rssHistoryResults(feed.Results[saved:])...)
		saved = len(feed.Results)
		if procErr != nil {
			if runErr == nil {
				runErr = procErr
			}
			log.Debug().Err(procErr).Str("title", result.Title).Msg("Cross-seed automation candidate failed")
		}

		processed++
		s.markFeedItem(ctx, result, lastStatus, status, infoHash)
	}

	completed := time.Now().UTC()
	run.CompletedAt = &completed

	switch {
	case run.CandidatesFailed > 0 && run.CrossSeedsAdded > 0:
		run.Status = models.CrossSeedRunStatusPartial
	case run.CandidatesFailed > 0 && run.CrossSeedsAdded == 0:
		run.Status = models.CrossSeedRunStatusFailed
	default:
		run.Status = models.CrossSeedRunStatusSuccess
	}

	summary := fmt.Sprintf("processed=%d candidates=%d added=%d skipped=%d failed=%d", processed, run.CandidatesFound, run.CrossSeedsAdded, run.CandidatesSkipped, run.CandidatesFailed)
	run.Message = &summary

	updateCtx := ctx
	if ctx.Err() != nil {
		run.Status = models.CrossSeedRunStatusFailed
		cancelMsg := "canceled by user"
		run.ErrorMessage = &cancelMsg
		updateCtx = context.WithoutCancel(ctx)
	}

	recorder.Close(context.WithoutCancel(ctx))
	if updated, updateErr := s.updateAutomationRunWithRetry(updateCtx, run); updateErr == nil {
		run = updated
	} else {
		log.Warn().Err(updateErr).Msg("Failed to persist automation run update")
	}

	if s.automationStore != nil {
		cutoff := time.Now().UTC().Truncate(24 * time.Hour).Add(-30 * 24 * time.Hour)
		if _, pruneErr := s.automationStore.PruneFeedItems(ctx, cutoff); pruneErr != nil {
			log.Debug().Err(pruneErr).Msg("Failed to prune cross-seed feed cache")
		}
	}

	return run, runErr
}

func (s *Service) processAutomationCandidate(ctx context.Context, run *rssRun, settings *models.CrossSeedAutomationSettings, autoCtx *automationContext, result jackett.SearchResult, opts AutomationRunOptions, indexerInfo map[int]jackett.EnabledIndexerInfo) (models.CrossSeedFeedItemStatus, *string, error) {
	sourceIndexer := result.Indexer
	if resolved := jackett.GetIndexerNameFromInfo(indexerInfo, result.IndexerID); resolved != "" {
		sourceIndexer = resolved
	}

	findReq := &FindCandidatesRequest{
		TorrentName:            result.Title,
		SourceIndexer:          sourceIndexer,
		FindIndividualEpisodes: settings.FindIndividualEpisodes,
	}
	if len(settings.TargetInstanceIDs) > 0 {
		findReq.TargetInstanceIDs = append([]int(nil), settings.TargetInstanceIDs...)
	}

	candidatesResp, err := s.findCandidatesWithAutomationContext(ctx, findReq, autoCtx)
	if err != nil {
		return failRSSItem(ctx, run, result, runresult.LookupFailed, fmt.Errorf("find candidates: %w", err))
	}

	candidateCount := len(candidatesResp.Candidates)
	var boundMatches []boundAnnouncementMatch
	seasonPackDivertible := candidatesResp.seasonPackUsableEpisodes > 0 && settings.SeasonPackAutomationEnabled
	if candidateCount == 0 && seasonPackDivertible {
		if hold, waits := s.seasonPackWait(ctx, s.listingSeasonPack(ctx, result.Title, result.InfoHashV1, result.InfoHashV2, settings.TargetInstanceIDs)); waits {
			run.CandidatesSkipped++
			run.Results = append(run.Results, rssResult(result, runresult.SeasonPackCooldown, ""))
			if hold.forGood {
				return models.CrossSeedFeedItemStatusProcessed, nil, nil
			}
			return models.CrossSeedFeedItemStatusSkipped, nil, nil
		}
	}
	if candidateCount == 0 && !seasonPackDivertible {
		boundMatches, err = s.findRSSAnnouncementMatches(ctx, result, settings, autoCtx)
		if err != nil {
			return failRSSItem(ctx, run, result, runresult.LookupFailed, fmt.Errorf("find RSS announcement matches: %w", err))
		}
		candidateCount = len(boundMatches)
	}
	if candidateCount == 0 && !seasonPackDivertible {
		run.CandidatesSkipped++
		run.Results = append(run.Results, rssResult(result, runresult.NoMatch, ""))
		return models.CrossSeedFeedItemStatusSkipped, nil, nil
	}
	if settings.SkipRecheck && len(boundMatches) > 0 {
		reason, message := runresult.SkippedRecheck, ""
		allowed := boundMatches[:0]
		for _, match := range boundMatches {
			switch {
			case !searchDecisionRequiresVerification(match.decision):
				allowed = append(allowed, match)
			case match.decision.FixTag:
				reason, message = runresult.SkippedRecheckFixTag, skippedFixTagMessage
			}
		}
		boundMatches = allowed
		candidateCount = len(boundMatches)
		if candidateCount == 0 {
			run.CandidatesSkipped++
			run.Results = append(run.Results, rssResult(result, reason, message))
			return models.CrossSeedFeedItemStatusSkipped, nil, nil
		}
	}

	run.CandidatesFound++

	if opts.DryRun {
		run.CandidatesSkipped++
		run.Results = append(run.Results, rssResult(result, runresult.WouldAdd, ""))
		return models.CrossSeedFeedItemStatusSkipped, nil, nil
	}

	precheckCandidates := candidatesResp.Candidates
	if len(boundMatches) > 0 {
		precheckCandidates = boundRSSPrecheckCandidates(boundMatches)
	}

	if result.InfoHashV1 != "" {
		allExist := true
		var existingResults []models.CrossSeedRunResult

		for _, candidate := range precheckCandidates {
			existing, exists, hashErr := s.syncManager.HasTorrentByAnyHash(ctx, candidate.InstanceID, infohash.ParseAll([]string{result.InfoHashV1}))
			if hashErr != nil {
				if errors.Is(hashErr, context.Canceled) || errors.Is(hashErr, context.DeadlineExceeded) {
					return failRSSItem(ctx, run, result, runresult.Canceled, fmt.Errorf("hash check canceled: %w", hashErr))
				}
				log.Warn().
					Err(hashErr).
					Int("instanceID", candidate.InstanceID).
					Str("instanceName", candidate.InstanceName).
					Str("hash", result.InfoHashV1).
					Str("title", result.Title).
					Msg("[RSS] Failed to check existing hash on instance, will proceed with download")
				allExist = false
				break
			}

			if exists && existing != nil {
				existingResults = append(existingResults, rssExistingResult(result, candidate, existing))
			} else {
				allExist = false
				break
			}
		}

		if allExist && len(existingResults) > 0 {
			run.CandidatesSkipped++
			run.Results = append(run.Results, existingResults...)

			log.Debug().
				Str("title", result.Title).
				Str("hash", result.InfoHashV1).
				Int("instances", len(existingResults)).
				Msg("[RSS] Skipped download - torrent already exists on all candidate instances (infohash pre-check)")

			return models.CrossSeedFeedItemStatusProcessed, &result.InfoHashV1, nil
		}
	}

	if commentURL := extractTorrentURLForCommentMatch(result.GUID, result.InfoURL); commentURL != "" {
		allExist := true
		var existingResults []models.CrossSeedRunResult

		for _, candidate := range precheckCandidates {
			if ctx.Err() != nil {
				return failRSSItem(ctx, run, result, runresult.Canceled, fmt.Errorf("comment URL pre-check canceled: %w", ctx.Err()))
			}

			found := false
			var matchedTorrent *qbt.Torrent

			for _, t := range candidate.Torrents {
				if t.Comment != "" && strings.Contains(t.Comment, commentURL) {
					found = true
					matchedTorrent = t
					break
				}
			}

			if found && matchedTorrent != nil {
				existingResults = append(existingResults, rssExistingResult(result, candidate, matchedTorrent))
			} else {
				allExist = false
				break
			}
		}

		if allExist && len(existingResults) > 0 {
			run.CandidatesSkipped++
			run.Results = append(run.Results, existingResults...)

			log.Debug().
				Str("title", result.Title).
				Str("commentURL", redact.URLString(commentURL)).
				Int("instances", len(existingResults)).
				Msg("[RSS] Skipped download - torrent already exists on all candidate instances (comment URL pre-check)")

			return models.CrossSeedFeedItemStatusProcessed, nil, nil
		}
	}

	torrentBytes, err := s.downloadTorrent(ctx, jackett.TorrentDownloadRequest{
		IndexerID:   result.IndexerID,
		DownloadURL: result.DownloadURL,
		GUID:        result.GUID,
		Title:       result.Title,
		Size:        result.Size,
	}, gazelleDownloadCooldownWait)
	if err != nil {
		return failRSSItem(ctx, run, result, runresult.DownloadFailed, err)
	}

	encodedTorrent := base64.StdEncoding.EncodeToString(torrentBytes)
	var (
		resp      *CrossSeedResponse
		invokeErr error
	)
	if len(boundMatches) == 0 {
		resp, invokeErr = s.injection.CrossSeed(ctx, s.newAutomationCrossSeedRequest(encodedTorrent, sourceIndexer, settings))
		if invokeErr != nil {
			return failRSSItem(ctx, run, result, runresult.RequestFailed, fmt.Errorf("cross-seed request: %w", invokeErr))
		}
	} else {
		resp, invokeErr = s.invokeBoundAnnouncementMatches(ctx, boundMatches, func(source boundAnnouncementMatch) *CrossSeedRequest {
			req := s.newAutomationCrossSeedRequest(encodedTorrent, sourceIndexer, settings)
			req.TargetInstanceIDs = []int{source.instanceID}
			req.SearchDecision = source.decision
			return req
		})
	}

	var infoHash *string
	if resp.TorrentInfo != nil && resp.TorrentInfo.Hash != "" {
		hash := resp.TorrentInfo.Hash
		infoHash = &hash
	}

	itemStatus := models.CrossSeedFeedItemStatusSkipped
	itemHasSuccess := false
	itemHasFailure := false
	itemHadExisting := false

	if len(resp.Results) == 0 {
		run.CandidatesSkipped++
		if resp.seasonPackHeldForGood {
			itemStatus = models.CrossSeedFeedItemStatusProcessed
		}
		run.Results = append(run.Results, rssResult(result, runresult.NoInstance, resp.seasonPackSkip))
		return itemStatus, infoHash, nil
	}

	for _, instanceResult := range resp.Results {
		mapped := rssResult(result, instanceResult.Status, instanceResult.Message)
		mapped.InstanceID = instanceResult.InstanceID
		mapped.InstanceName = instanceResult.InstanceName
		mapped.Success = instanceResult.Success
		mapped.CrossSeedInstanceID = instanceResult.CrossSeedInstanceID
		mapped.CrossSeedInstanceName = instanceResult.CrossSeedInstanceName
		if instanceResult.MatchedTorrent != nil {
			hash := instanceResult.MatchedTorrent.Hash
			name := instanceResult.MatchedTorrent.Name
			mapped.MatchedTorrentHash = &hash
			mapped.MatchedTorrentName = &name
		}

		run.Results = append(run.Results, mapped)

		switch instanceResult.class() {
		case ClassAdded:
			itemHasSuccess = true
			run.CrossSeedsAdded++
		case ClassExists:
			itemHadExisting = true
		case ClassSkipped:
		case ClassStranded, ClassFailed:
			itemHasFailure = true
			run.CandidatesFailed++
		}
	}

	switch {
	case itemHasSuccess:
		itemStatus = models.CrossSeedFeedItemStatusProcessed
	case itemHasFailure:
		itemStatus = models.CrossSeedFeedItemStatusFailed
	case itemHadExisting || resp.seasonPackHeldForGood:
		itemStatus = models.CrossSeedFeedItemStatusProcessed
		run.CandidatesSkipped++
	default:
		itemStatus = models.CrossSeedFeedItemStatusSkipped
		run.CandidatesSkipped++
	}

	return itemStatus, infoHash, invokeErr
}

func rssResult(item jackett.SearchResult, reason runresult.Reason, message string) models.CrossSeedRunResult {
	result := models.CrossSeedRunResult{
		IndexerName: item.Indexer,
		Title:       item.Title,
		Success:     reason.Class() == runresult.ClassAdded,
		Status:      reason.String(),
		Message:     message,
	}
	describeRunResult(&result)
	return result
}

func rssExistingResult(item jackett.SearchResult, candidate CrossSeedCandidate, existing *qbt.Torrent) models.CrossSeedRunResult {
	result := rssResult(item, runresult.Exists, "")
	result.InstanceID = candidate.InstanceID
	result.InstanceName = candidate.InstanceName
	result.MatchedTorrentHash = new(existing.Hash)
	result.MatchedTorrentName = new(existing.Name)
	return result
}

func failRSSItem(ctx context.Context, run *rssRun, item jackett.SearchResult, reason runresult.Reason, err error) (models.CrossSeedFeedItemStatus, *string, error) {
	if ctx.Err() != nil {
		reason = runresult.Canceled
	}
	run.CandidatesFailed++
	run.Results = append(run.Results, rssResult(item, reason, err.Error()))
	return models.CrossSeedFeedItemStatusFailed, nil, err
}

func describeRunResult(result *models.CrossSeedRunResult) {
	reason := runresult.Parse(result.Status)
	result.Class = string(reason.Class())
	result.Reason = reason.Code()
	result.Message = redact.StripURLs(result.Message)
	if reason.Code() == runresult.Unknown && result.Message == "" {
		result.Message = result.Status
	}
}

type rssRun struct {
	*models.CrossSeedRun
	Results []models.CrossSeedRunResult
}

func rssHistoryResults(results []models.CrossSeedRunResult) []runhistory.Result {
	out := make([]runhistory.Result, 0, len(results))
	for _, result := range results {
		reason := runresult.Parse(result.Status)
		history := runhistory.Result{
			Reason:                reason,
			ReleaseTitle:          result.Title,
			IndexerName:           result.IndexerName,
			InstanceID:            result.InstanceID,
			InstanceName:          result.InstanceName,
			CrossSeedInstanceID:   result.CrossSeedInstanceID,
			CrossSeedInstanceName: result.CrossSeedInstanceName,
			Detail:                result.Message,
		}
		if result.MatchedTorrentHash != nil {
			history.TorrentHash = *result.MatchedTorrentHash
		}
		if result.MatchedTorrentName != nil {
			history.TorrentName = *result.MatchedTorrentName
		}
		out = append(out, history)
	}
	return out
}

func (s *Service) markFeedItem(ctx context.Context, result jackett.SearchResult, previous, status models.CrossSeedFeedItemStatus, infoHash *string) {
	if s.automationStore == nil {
		return
	}

	if status == previous && infoHash == nil {
		if err := s.automationStore.TouchFeedItem(ctx, result.GUID, result.IndexerID, time.Now()); err != nil {
			log.Debug().Err(err).Str("guid", redact.URLString(result.GUID)).Msg("Failed to refresh cross-seed feed item last seen")
		}
		return
	}

	item := &models.CrossSeedFeedItem{
		GUID:       result.GUID,
		IndexerID:  result.IndexerID,
		Title:      result.Title,
		LastStatus: status,
		InfoHash:   infoHash,
	}

	if err := s.automationStore.MarkFeedItem(ctx, item); err != nil {
		log.Debug().Err(err).Str("guid", redact.URLString(result.GUID)).Msg("Failed to persist cross-seed feed item state")
	}
}

func (s *Service) buildAutomationSnapshots(ctx context.Context, targetInstanceIDs []int, settings *models.CrossSeedAutomationSettings) *automationSnapshots {
	if s == nil {
		return nil
	}

	snapshots := &automationSnapshots{
		instances: make(map[int]*automationInstanceSnapshot),
	}

	instanceIDs := normalizeInstanceIDs(targetInstanceIDs)
	if len(instanceIDs) == 0 {
		instances, err := s.instanceStore.List(ctx)
		if err != nil {
			log.Warn().Err(err).Msg("Failed to list instances for automation snapshot")
			return nil
		}
		for _, inst := range instances {
			if inst == nil {
				continue
			}
			instanceIDs = append(instanceIDs, inst.ID)
			snapshots.instances[inst.ID] = &automationInstanceSnapshot{
				instance: inst,
			}
		}
	}

	var rssFilter sourceFilter
	if settings != nil {
		rssFilter = defaultsFor(triggerRSS, settings).sourceFilter
	}
	hasRSSSourceFilters := rssFilter.hasRules()

	if settings != nil {
		log.Debug().
			Strs("includeCategories", settings.RSSSourceCategories).
			Strs("excludeCategories", settings.RSSSourceExcludeCategories).
			Strs("includeTags", settings.RSSSourceTags).
			Strs("excludeTags", settings.RSSSourceExcludeTags).
			Bool("hasFilters", hasRSSSourceFilters).
			Msg("[RSS] Source filter settings loaded for automation snapshot")
	}

	for _, instanceID := range instanceIDs {
		snap := snapshots.instances[instanceID]
		if snap == nil {
			instance, err := s.instanceStore.Get(ctx, instanceID)
			if err != nil {
				log.Warn().Err(err).Int("instanceID", instanceID).Msg("Failed to get instance for automation snapshot")
				continue
			}
			snap = &automationInstanceSnapshot{instance: instance}
			snapshots.instances[instanceID] = snap
		}

		torrents, err := s.syncManager.GetTorrentRefs(ctx, instanceID, qbittorrent.TorrentRefFilter{})
		if err != nil {
			log.Warn().
				Err(err).
				Int("instanceID", instanceID).
				Str("instanceName", snap.instance.Name).
				Msg("Failed to get torrents for automation snapshot, skipping")
			continue
		}

		if hasRSSSourceFilters {
			var counts sourceFilterCounts
			originalCount := len(torrents)
			filtered := make([]*qbt.Torrent, 0, len(torrents))
			for _, torrent := range torrents {
				kept := rssFilter.match(torrent)
				counts.add(torrent.Category, kept)
				if kept {
					filtered = append(filtered, torrent)
				}
			}
			torrents = filtered

			if !counts.empty() {
				log.Debug().
					Int("instanceID", instanceID).
					Str("instanceName", snap.instance.Name).
					Int("original", originalCount).
					Int("filtered", len(torrents)).
					Strs("excludedCategories", categoryCountSummary(counts.excluded)).
					Strs("includedCategories", categoryCountSummary(counts.included)).
					Msg("[RSS] Source filter results")
			}
		}

		snap.torrents = torrents
	}

	if len(snapshots.instances) == 0 {
		return nil
	}

	return snapshots
}

func (s *Service) findRSSAnnouncementMatches(ctx context.Context, result jackett.SearchResult, settings *models.CrossSeedAutomationSettings, autoCtx *automationContext) ([]boundAnnouncementMatch, error) {
	if result.Size <= 0 || settings == nil {
		return nil, nil
	}

	candidate := namedRelease{release: s.releaseCache.Parse(result.Title), rawName: result.Title}
	aliasLookup := sync.OnceValues(func() ([]string, *models.EpisodeMap) {
		return s.announceAliasTitles(ctx, result.Title, DetermineContentType(candidate.release).ContentType)
	})
	snapshots := (*automationSnapshots)(nil)
	if autoCtx != nil {
		snapshots = autoCtx.snapshots
	}
	if snapshots == nil {
		snapshots = s.buildAutomationSnapshots(ctx, settings.TargetInstanceIDs, settings)
	}
	if snapshots == nil {
		return nil, nil
	}

	instanceIDs := make([]int, 0, len(snapshots.instances))
	for instanceID := range snapshots.instances {
		instanceIDs = append(instanceIDs, instanceID)
	}
	sort.Ints(instanceIDs)

	gate := s.sourceGate()
	rssFilter := defaultsFor(triggerRSS, settings).sourceFilter
	matches := make([]boundAnnouncementMatch, 0, len(instanceIDs))
	for _, instanceID := range instanceIDs {
		snapshot := snapshots.instances[instanceID]
		if snapshot == nil || snapshot.instance == nil {
			continue
		}
		for _, torrent := range snapshot.torrents {
			if gate.check(torrent, rssFilter) != sourcePass {
				continue
			}
			if sourceSize := searchSourceSize(torrent); sourceSize <= 0 || sourceSize != result.Size {
				continue
			}

			aliasTitles, episodeMap := aliasLookup()
			decision := s.classifyAnnouncementSource(ctx, snapshot.instance.ID, torrent, candidate, result.Size, announcementMatchPolicy{
				findIndividualEpisodes: settings.FindIndividualEpisodes,
				rescueTitleMismatches:  settings.RescueTitleMismatches && !settings.SkipRecheck,
				allowUnknownSize:       false,
				candidateTitles:        aliasTitles,
				episodeMap:             episodeMap,
			})
			if !decision.replayable || !decision.decision.Accepted {
				continue
			}

			match := boundAnnouncementMatch{
				instanceID:   snapshot.instance.ID,
				instanceName: snapshot.instance.Name,
				torrent:      torrent,
				decision:     decision.decision.provenance().bindSource(snapshot.instance.ID, parseHash(torrent.Hash)),
			}
			matches = append(matches, match)
		}
	}
	sortBoundAnnouncementMatches(matches)

	return matches, nil
}

func (s *Service) newAutomationCrossSeedRequest(encodedTorrent, sourceIndexer string, settings *models.CrossSeedAutomationSettings) *CrossSeedRequest {
	req := defaultsFor(triggerRSS, settings).request(encodedTorrent, sourceIndexer)
	req.TargetInstanceIDs = append([]int(nil), settings.TargetInstanceIDs...)
	return req
}

func boundRSSPrecheckCandidates(matches []boundAnnouncementMatch) []CrossSeedCandidate {
	candidates := make([]CrossSeedCandidate, 0, len(matches))
	for _, match := range matches {
		if len(candidates) == 0 || candidates[len(candidates)-1].InstanceID != match.instanceID {
			candidates = append(candidates, CrossSeedCandidate{
				InstanceID:   match.instanceID,
				InstanceName: match.instanceName,
			})
		}
		last := &candidates[len(candidates)-1]
		last.Torrents = append(last.Torrents, match.torrent)
	}
	return candidates
}

func (s *Service) automationCacheKey(name string, findIndividual bool) string {
	if s == nil {
		return ""
	}

	if isTVSeasonPack(s.matcher().parseSeasonPackName(name)) {
		return fmt.Sprintf("pack|%s|%t", name, findIndividual)
	}

	release := s.releaseCache.Parse(name)
	title := s.stringNormalizer.Normalize(release.Title)
	group := s.stringNormalizer.Normalize(release.Group)
	source := s.stringNormalizer.Normalize(release.Source)
	resolution := s.stringNormalizer.Normalize(release.Resolution)
	collection := s.stringNormalizer.Normalize(release.Collection)

	return fmt.Sprintf("%s|%d|%d|%d|%d|%s|%s|%s|%s|%t",
		title,
		release.Type,
		release.Series,
		release.Episode,
		release.Year,
		group,
		source,
		resolution,
		collection,
		findIndividual)
}

func (s *Service) findCandidatesWithAutomationContext(ctx context.Context, req *FindCandidatesRequest, autoCtx *automationContext) (*FindCandidatesResponse, error) {
	if autoCtx == nil {
		return s.findCandidates(ctx, req, nil)
	}

	if autoCtx.candidateCache == nil {
		autoCtx.candidateCache = make(map[string]*FindCandidatesResponse)
	}

	cacheKey := s.automationCacheKey(req.TorrentName, req.FindIndividualEpisodes)
	if cacheKey != "" {
		if cached, ok := autoCtx.candidateCache[cacheKey]; ok {
			return cached, nil
		}
	}

	resp, err := s.findCandidates(ctx, req, autoCtx.snapshots)
	if err != nil {
		return nil, err
	}

	if cacheKey != "" {
		autoCtx.candidateCache[cacheKey] = resp
	}
	return resp, nil
}

func extractTorrentURLForCommentMatch(guid, infoURL string) string {
	if url := parseTorrentDetailsURL(guid); url != "" {
		return url
	}

	if url := parseTorrentDetailsURL(infoURL); url != "" {
		return url
	}

	return ""
}

func parseTorrentDetailsURL(rawURL string) string {
	if rawURL == "" {
		return ""
	}

	if !strings.HasPrefix(rawURL, "https://") {
		return ""
	}

	if strings.Contains(rawURL, "/torrents/") || strings.Contains(rawURL, "/details/") {
		return rawURL
	}

	return ""
}
