// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"

	"github.com/autobrr/go-cache/ttlcache"
	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/cespare/xxhash/v2"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/dbinterface"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/activity"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/crossseedroute"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/internal/services/runhistory"
)

type dedupCacheEntry struct {
	deduplicated    []*qbt.Torrent
	duplicateHashes map[string][]string
}

type SearchRunOptions struct {
	triggerDefaults

	InstanceID             int
	InstanceIDs            []int
	Categories             []string
	Tags                   []string
	ExcludeCategories      []string
	ExcludeTags            []string
	IntervalSeconds        int
	SitePick               models.SitePick
	CooldownMinutes        int
	RequestedBy            string
	SpecificHashes         []string
	RescueTitleMismatches  bool
	EnsembleSeasonSearch   bool
	SkipIndividualEpisodes bool
	MaxAddedAgeDays        int
	Kind                   models.CrossSeedSearchRunKind
	ScheduleMaxSearches    int
	ScheduleMaxAgeDays     int

	SeededSearchTags           *[]string
	SkipAutoResumeSeededSearch *bool

	instanceNames map[int]string
}

type candidateStaleWork struct {
	indexerIDs   []int
	gazelle      bool
	searched     bool
	newToRedOps  bool
	newToIndexer bool
}

type SearchRunStatus struct {
	Running                  bool                           `json:"running"`
	Run                      *models.CrossSeedSearchRun     `json:"run,omitempty"`
	CurrentTorrent           *SearchCandidateStatus         `json:"currentTorrent,omitempty"`
	RecentResults            []models.CrossSeedSearchResult `json:"recentResults"`
	NextRunAt                *time.Time                     `json:"nextRunAt,omitempty"`
	EffectiveIntervalSeconds int                            `json:"effectiveIntervalSeconds,omitempty"`
	SecondsPerTorrent        float64                        `json:"secondsPerTorrent,omitzero"`
	NextScheduledRunAt       *time.Time                     `json:"nextScheduledRunAt,omitempty"`
	Sources                  []models.SearchRunSource       `json:"sources,omitempty"`
}

type SearchCandidateStatus struct {
	InstanceID  int      `json:"instanceId,omitzero"`
	TorrentHash string   `json:"torrentHash"`
	TorrentName string   `json:"torrentName"`
	Category    string   `json:"category"`
	Tags        []string `json:"tags"`
}

type searchRunHistory interface {
	Add(ctx context.Context, results ...runhistory.Result)
	Progressed(ctx context.Context)
	Commit(ctx context.Context) bool
	Close(ctx context.Context)
}

type searchSource struct {
	instanceID           int
	queue                []*qbt.Torrent
	index                int
	skipCache            map[string]bool
	staleWork            map[string]candidateStaleWork
	duplicateHashes      map[string][]string
	duplicateSourceSites map[string][]string
	historySnapshot      *searchHistorySnapshot
	firstSearches        int
	newestFirst          map[string]int
	movedToRepeats       []*qbt.Torrent
	firstSearch          firstSearchCheck
	status               models.SearchRunSource

	unsavedResults   bool
	loaded, matched  bool
	searched         bool
	blocked, suspect bool
	turnedOff        bool
	failedOn         int
	blockedOn        clientKey
}

type searchCandidate struct {
	source  *searchSource
	torrent *qbt.Torrent
}

type searchRunState struct {
	run     *models.CrossSeedSearchRun
	opts    SearchRunOptions
	sources []*searchSource
	clients *clientChecks
	source  *searchSource
	queue   models.LibraryScanQueue
	turns   map[models.LibraryScanQueue]int
	unsaved map[models.LibraryScanQueue]int

	uncommitted      bool
	currentCandidate *SearchCandidateStatus
	unfinished       *searchSource
	recentResults    []models.CrossSeedSearchResult
	added            []models.CrossSeedSearchResult
	history          searchRunHistory
	nextWake         time.Time
	lastError        error
	lastCandidateErr error
	outages          []string
	newOutages       []string

	resolvedTorznabIndexerIDs []int
	torznabErr                error
	torznabSearched           bool

	searches int

	gazelleClients *gazelleClientSet
	gazellePace    time.Duration
}

func normalizeSearchRunTiming(intervalSeconds, cooldownMinutes int, gazelleOnly bool) (int, int) {
	if gazelleOnly {
		intervalSeconds = 0
	} else {
		intervalSeconds = max(intervalSeconds, minSearchIntervalSecondsTorznab)
	}
	return intervalSeconds, max(cooldownMinutes, minSearchCooldownMinutes)
}

func (s *Service) updateSearchRunWithRetry(ctx context.Context, run *models.CrossSeedSearchRun) error {
	const maxRetries = 3
	var lastErr error

	for attempt := range maxRetries {
		if attempt > 0 {
			time.Sleep(time.Duration(attempt) * 100 * time.Millisecond)
		}

		err := s.automationStore.UpdateSearchRun(ctx, run)
		if err == nil {
			return nil
		}

		lastErr = err
		log.Warn().Err(err).Int("attempt", attempt+1).Int64("runID", run.ID).Msg("Failed to update search run, retrying")
	}

	log.Error().Err(lastErr).Int64("runID", run.ID).Msg("Failed to update search run after retries")
	return lastErr
}

func (s *Service) StartSearchRun(ctx context.Context, opts SearchRunOptions) (*models.CrossSeedSearchRun, error) {
	if s.automationStore == nil {
		return nil, errors.New("cross-seed automation not configured")
	}

	if err := s.validateSearchRunOptions(ctx, &opts); err != nil {
		return nil, err
	}

	settings, err := s.GetAutomationSettings(ctx)
	if err != nil {
		return nil, err
	}
	if settings == nil {
		settings = models.DefaultCrossSeedAutomationSettings()
	}
	gazelleClients, gazelleErr := s.buildGazelleClientSet(ctx, settings)
	if gazelleErr != nil {
		log.Warn().Err(gazelleErr).Str("kind", string(opts.Kind)).Msg("[CROSSSEED-SEARCH] Failed to initialize Gazelle client cache; continuing without Gazelle")
	}
	gazelleKeys := gazelleClients.hosts()
	sites := s.resolveSitePick(ctx, opts.SitePick, gazelleKeys)
	torznabIDs, torznabErr := s.runIndexerIDs(ctx, sites, gazelleKeys)
	var usableKeys []string
	if gazelleErr == nil && !gazelleClients.disabled() {
		usableKeys = slices.Collect(maps.Keys(gazelleClients.byHost))
	}
	asksGazelle := sites.asksGazelle(usableKeys)
	switch {
	case torznabErr != nil && !asksGazelle:
		return nil, fmt.Errorf("failed to load enabled torznab indexers: %w", torznabErr)
	case torznabErr != nil:
		log.Warn().Err(torznabErr).Str("kind", string(opts.Kind)).Msg("[CROSSSEED-SEARCH] Failed to probe Torznab indexers; continuing in Gazelle-only mode")
		torznabIDs = nil
		torznabErr = fmt.Errorf("load torznab indexers: %w", torznabErr)
	case len(torznabIDs) == 0 && !asksGazelle:
		return nil, pickWithoutSourceError(opts.SitePick, ErrNoIndexersConfigured)
	}
	opts.useSitePick(sites, torznabIDs)

	opts.triggerDefaults = defaultsFor(triggerSeededSearch, settings)
	opts.addTags = normalizeStringSlice(*cmp.Or(opts.SeededSearchTags, &opts.addTags))
	opts.skipAutoResume = *cmp.Or(opts.SkipAutoResumeSeededSearch, &opts.skipAutoResume)
	opts.sourceFilter = sourceFilter{opts.Categories, opts.Tags, opts.ExcludeCategories, opts.ExcludeTags}
	searchLimit := 0
	if opts.Kind == models.CrossSeedSearchRunKindScheduled {
		searchLimit = opts.ScheduleMaxSearches
	}
	opts.RescueTitleMismatches = settings.RescueTitleMismatches && !settings.SkipRecheck
	opts.EnsembleSeasonSearch = settings.SeasonPackAutomationEnabled &&
		len(opts.SpecificHashes) == 0 && len(torznabIDs) > 0

	opts.IntervalSeconds, opts.CooldownMinutes = normalizeSearchRunTiming(opts.IntervalSeconds, opts.CooldownMinutes, len(torznabIDs) == 0)

	sources, clients, err := s.checkSourcesBeforeStart(ctx, &opts)
	if err != nil {
		return nil, err
	}

	s.searchMu.Lock()
	if s.searchCancel != nil {
		s.searchMu.Unlock()
		return nil, ErrSearchRunActive
	}

	newRun := &models.CrossSeedSearchRun{
		InstanceID: opts.InstanceID,
		Kind:       opts.Kind,
		Status:     models.CrossSeedSearchRunStatusRunning,
		StartedAt:  time.Now().UTC(),
		Filters: models.CrossSeedSearchFilters{
			Categories:        slices.Clone(opts.Categories),
			Tags:              slices.Clone(opts.Tags),
			ExcludeCategories: slices.Clone(opts.ExcludeCategories),
			ExcludeTags:       slices.Clone(opts.ExcludeTags),
		},
		IndexerIDs:      opts.recordedIndexerIDs(),
		IntervalSeconds: opts.IntervalSeconds,
		CooldownMinutes: opts.CooldownMinutes,
		SearchLimit:     searchLimit,
	}
	if opts.combined() {
		newRun.InstanceID, newRun.Sources = 0, (&searchRunState{opts: opts, sources: sources}).sourceStatuses()
	}

	createRun := s.automationStore.CreateSearchRun
	if opts.combined() && opts.Kind == models.CrossSeedSearchRunKindScheduled {
		createRun = s.automationStore.CreateScheduledSearchRun
	}
	storedRun, err := createRun(ctx, newRun)
	if err != nil {
		s.searchMu.Unlock()
		return nil, err
	}

	s.nameRunInstances(storedRun)

	state := &searchRunState{
		run:           storedRun,
		opts:          opts,
		sources:       sources,
		clients:       clients,
		recentResults: make([]models.CrossSeedSearchResult, 0, 10),
		history:       s.libraryRunHistory(storedRun),
		torznabErr:    torznabErr,
		gazelleClients: func() *gazelleClientSet {
			if gazelleErr != nil {
				return &gazelleClientSet{byHost: map[string]*gazellemusic.Client{}}
			}
			if gazelleClients == nil {
				return &gazelleClientSet{byHost: map[string]*gazellemusic.Client{}}
			}
			return gazelleClients
		}(),
	}

	state.resolvedTorznabIndexerIDs = torznabIDs
	if opts.IntervalSeconds == 0 {
		state.gazellePace = sites.gazellePace(usableKeys)
	}

	runCtx, cancel := context.WithCancel(context.Background())
	s.searchCancel = cancel
	s.searchState = state
	s.searchMu.Unlock()

	s.activityPublisher.Publish(activity.Event{Kind: activity.KindCrossSeedSearch, InstanceID: storedRun.InstanceID})

	started := cloneSearchRun(storedRun)
	go s.searchRunLoop(withRecheckReporting(withRouteRun(runCtx)), state)

	return started, nil
}

func (s *Service) libraryRunHistory(run *models.CrossSeedSearchRun) *runhistory.Recorder {
	if len(run.Sources) == 0 {
		return s.runHistory.Record(runhistory.Library, run.ID).WithRowFacts(func(ctx context.Context, saved runhistory.ClassCounts) error {
			return s.automationStore.SaveSearchRunFailedResults(ctx, run.ID, saved.Failed+saved.Stranded)
		})
	}
	return s.runHistory.RecordBySource(run.ID, func(ctx context.Context, tx dbinterface.TxQuerier) error {
		return s.automationStore.SaveCombinedRun(ctx, tx, run)
	})
}

func (s *Service) CancelSearchRun() {
	s.searchMu.RLock()
	cancel := s.searchCancel
	s.searchMu.RUnlock()
	if cancel != nil {
		cancel()
	}
}

func (s *Service) GetSearchRunStatus(ctx context.Context) (*SearchRunStatus, error) {
	status := &SearchRunStatus{Running: false, RecentResults: []models.CrossSeedSearchResult{}}

	s.searchMu.RLock()
	state := s.searchState
	if state != nil && state.run.CompletedAt == nil && state.opts.RequestedBy != "completion" {
		status.Running = true
		status.Run = cloneSearchRun(state.run)
		status.EffectiveIntervalSeconds = state.opts.IntervalSeconds
		status.SecondsPerTorrent = state.gazellePace.Seconds()
		if state.currentCandidate != nil {
			candidate := *state.currentCandidate
			status.CurrentTorrent = &candidate
		}
		if len(state.recentResults) > 0 {
			status.RecentResults = append(status.RecentResults, state.recentResults...)
		}
		if !state.nextWake.IsZero() {
			next := state.nextWake
			status.NextRunAt = &next
		}
		status.Sources = state.sourceStatuses()
		status.Run.Sources = status.Sources
	}
	s.searchMu.RUnlock()

	status.NextScheduledRunAt = s.nextScheduledSearchRunAt(ctx)
	return status, nil
}

func cloneSearchRun(run *models.CrossSeedSearchRun) *models.CrossSeedSearchRun {
	if run == nil {
		return nil
	}

	cloned := *run
	cloned.Filters = models.CrossSeedSearchFilters{
		Categories:        slices.Clone(run.Filters.Categories),
		Tags:              slices.Clone(run.Filters.Tags),
		ExcludeCategories: slices.Clone(run.Filters.ExcludeCategories),
		ExcludeTags:       slices.Clone(run.Filters.ExcludeTags),
	}
	cloned.IndexerIDs = append([]int(nil), run.IndexerIDs...)
	cloned.GazelleSummary = cloneGazelleSummary(run.GazelleSummary)

	return &cloned
}

func cloneGazelleSummary(summary []models.CrossSeedGazelleSiteSummary) []models.CrossSeedGazelleSiteSummary {
	cloned := slices.Clone(summary)
	for i := range cloned {
		cloned[i].NotAsked = maps.Clone(summary[i].NotAsked)
	}
	return cloned
}

type LibraryRun struct {
	*models.CrossSeedSearchRun
	runhistory.RunCounts
}

type LibraryRunSummary struct {
	LastRun     *LibraryRun `json:"lastRun"`
	Added7Days  int         `json:"added7Days"`
	Failed7Days int         `json:"failed7Days"`
}

type LibraryRunList struct {
	Runs         []LibraryRun                    `json:"runs"`
	FilterCounts models.CrossSeedRunFilterCounts `json:"filterCounts"`
	Summary      LibraryRunSummary               `json:"summary"`
	HasOlder     bool                            `json:"hasOlder"`
}

func (s *Service) ListSearchRuns(ctx context.Context, instanceID int, filter models.CrossSeedRunFilter, limit, offset int) (*LibraryRunList, error) {
	list := &LibraryRunList{Runs: []LibraryRun{}}
	if s.automationStore == nil {
		return list, nil
	}
	scope := models.SearchRunScope{InstanceID: instanceID, Combined: s.MultiInstanceLibraryScan()}
	runs, err := s.automationStore.ListSearchRuns(ctx, scope, filter, limit, offset)
	if err != nil {
		return nil, fmt.Errorf("list library runs: %w", err)
	}
	if list.FilterCounts, err = s.automationStore.CountSearchRuns(ctx, scope); err != nil {
		return nil, fmt.Errorf("count library runs: %w", err)
	}
	if list.Summary.Added7Days, list.Summary.Failed7Days, err = s.automationStore.SearchRunTotalsSince(ctx, scope, time.Now().Add(-runhistory.KeepFor)); err != nil {
		return nil, fmt.Errorf("sum library runs: %w", err)
	}
	latest := runs
	if offset > 0 || filter != models.CrossSeedRunFilterAll {
		latest, err = s.automationStore.ListSearchRuns(ctx, scope, models.CrossSeedRunFilterAll, 1, 0)
		if err != nil {
			return nil, fmt.Errorf("load latest library run: %w", err)
		}
	}

	ids := make([]int64, 0, len(runs)+1)
	for _, run := range runs {
		ids = append(ids, run.ID)
	}
	if len(latest) > 0 && !slices.Contains(ids, latest[0].ID) {
		ids = append(ids, latest[0].ID)
	}
	counts, err := s.runHistory.RunCounts(ctx, runhistory.Library, ids)
	if err != nil {
		return nil, fmt.Errorf("count library run results: %w", err)
	}
	if err := s.countRunSources(ctx, slices.Concat(runs, latest), instanceID, counts); err != nil {
		return nil, err
	}
	s.nameRunInstances(slices.Concat(runs, latest)...)
	withCounts := func(run *models.CrossSeedSearchRun) LibraryRun {
		totals := counts[run.ID]
		if !run.ResultsKept {
			totals = runhistory.RunCounts{
				Counts:       runhistory.ClassCounts{Added: run.CrossSeedsAdded, Failed: run.TorrentsFailed, Skipped: run.TorrentsSkipped},
				ReasonCounts: runhistory.ReasonCounts{},
			}
		}
		return LibraryRun{CrossSeedSearchRun: run, RunCounts: totals}
	}
	for _, run := range runs {
		list.Runs = append(list.Runs, withCounts(run))
	}
	if len(latest) > 0 {
		lastRun := withCounts(latest[0])
		list.Summary.LastRun = &lastRun
	}
	list.HasOlder = max(offset, 0)+len(runs) < list.FilterCounts.Of(filter)
	return list, nil
}

func (s *Service) SearchRunResults(ctx context.Context, runID int64, query runhistory.Query) (*runhistory.Page, error) {
	if s.automationStore == nil {
		return nil, ErrSearchRunNotFound
	}
	run, err := s.automationStore.GetVisibleSearchRun(ctx, runID, s.MultiInstanceLibraryScan())
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrSearchRunNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("load library run: %w", err)
	}
	if !scopeResults(run, &query) {
		return nil, ErrSearchRunNotFound
	}
	page, err := s.runHistory.Results(ctx, runhistory.Library, run.ID, run.ResultsKept, query)
	if err != nil {
		return nil, fmt.Errorf("read library run results: %w", err)
	}
	return page, nil
}

func (s *Service) validateSearchRunOptions(ctx context.Context, opts *SearchRunOptions) error {
	if opts == nil {
		return fmt.Errorf("%w: options cannot be nil", ErrInvalidRequest)
	}
	if err := s.selectSearchInstances(opts); err != nil {
		return err
	}
	opts.Categories = normalizeStringSlice(opts.Categories)
	opts.Tags = normalizeStringSlice(opts.Tags)
	opts.ExcludeCategories = normalizeStringSlice(opts.ExcludeCategories)
	opts.ExcludeTags = normalizeStringSlice(opts.ExcludeTags)
	opts.SitePick = opts.SitePick.Clean()
	if opts.RequestedBy == "" {
		opts.RequestedBy = "manual"
	}
	if opts.Kind == "" {
		opts.Kind = models.CrossSeedSearchRunKindManual
	}

	opts.instanceNames = make(map[int]string, len(opts.InstanceIDs))
	for _, instanceID := range opts.InstanceIDs {
		instance, err := s.instanceStore.Get(ctx, instanceID)
		if errors.Is(err, models.ErrInstanceNotFound) {
			return fmt.Errorf("%w: instance %d not found", ErrInvalidRequest, instanceID)
		}
		if err != nil {
			return fmt.Errorf("load instance: %w", err)
		}
		if !opts.combined() {
			if err := s.refuseDisabledSource(instance); err != nil {
				return err
			}
			if err := s.placement.checkScanRoute(ctx, instance.ID); err != nil {
				return err
			}
		}
		opts.instanceNames[instance.ID] = instance.Name
	}
	return nil
}

func (s *placement) checkScanRoute(ctx context.Context, instanceID int) error {
	if s.crossSeedRoutes == nil {
		return nil
	}
	route, err := s.crossSeedRoutes.CrossSeedRouteStore.Get(ctx, instanceID)
	if err != nil {
		return fmt.Errorf("read cross-seed route: %w", err)
	}
	if route == nil {
		return nil
	}
	err = s.crossSeedRoutes.CheckAvailable(ctx, route.CrossSeedInstanceID, true)
	if errors.Is(err, crossseedroute.ErrUnavailable) {
		return fmt.Errorf("%w: %w", ErrInvalidRequest, crossseedroute.CrossSeedUnavailable(err))
	}
	if err != nil {
		return fmt.Errorf("check Cross-seed instance: %w", err)
	}
	return nil
}

func (s *Service) contentPrefilterRejectionForCrossSeedResponse(instanceID int, sourceHash string, indexerID int, resp *CrossSeedResponse) (contentPrefilterRejectedTorrent, bool) {
	if resp == nil {
		return contentPrefilterRejectedTorrent{}, false
	}

	hasExistingResult := false
	hashes := make([]string, 0, len(resp.Results)+1)
	if resp.TorrentInfo != nil {
		hashes = append(hashes, resp.TorrentInfo.Hash)
	}
	for _, result := range resp.Results {
		if result.class() != ClassExists {
			continue
		}
		hasExistingResult = true
		if result.MatchedTorrent != nil {
			hashes = append(hashes, result.MatchedTorrent.Hash)
		}
	}
	if !hasExistingResult {
		return contentPrefilterRejectedTorrent{}, false
	}

	return s.contentPrefilterRejectionForHashes(instanceID, sourceHash, indexerID, parseHashes(hashes...))
}

func (s *Service) searchRunLoop(ctx context.Context, state *searchRunState) {
	defer func() {
		canceled := ctx.Err() == context.Canceled
		s.finalizeSearchRun(state, canceled)
	}()

	err := s.refreshSearchQueue(ctx, state)
	if err == nil {
		err = s.searchInTurns(ctx, state)
	}
	if ctx.Err() == nil || !state.opts.combined() {
		state.lastError = err
	}
}

func (s *Service) searchInTurns(ctx context.Context, state *searchRunState) error {
	interval := time.Duration(state.opts.IntervalSeconds) * time.Second

	for ctx.Err() == nil {
		candidate, found, err := s.nextTurnCandidate(ctx, state)
		if err != nil || !found || (state.opts.combined() && ctx.Err() != nil) {
			return err
		}

		s.setCurrentCandidate(state, candidate)

		delayAfterCandidate, err := s.processSearchCandidate(ctx, state, candidate)
		if err != nil && !errors.Is(err, context.Canceled) {
			state.lastCandidateErr = err
		}
		if delayAfterCandidate {
			s.endTurn(ctx, state)
		}

		if delayAfterCandidate && state.opts.Kind == models.CrossSeedSearchRunKindScheduled && state.opts.ScheduleMaxSearches > 0 {
			state.searches++
			if state.searches >= state.opts.ScheduleMaxSearches {
				s.stopAtSearchLimit(ctx, state)
				return nil
			}
		}

		if interval > 0 && delayAfterCandidate {
			next := time.Now().Add(interval)
			if err := s.settleSource(ctx, state, candidate.source); err != nil {
				return err
			}
			s.setNextWake(state, next)
			t := time.NewTimer(time.Until(next))
			select {
			case <-ctx.Done():
				t.Stop()
				return nil
			case <-t.C:
			}
			s.setNextWake(state, time.Time{})
		}
	}
	return nil
}

func (s *Service) stopAtSearchLimit(ctx context.Context, state *searchRunState) {
	state.clients.reread, state.clients.atLimit = true, true
	if err := s.checkSources(ctx, state); err != nil && ctx.Err() == nil {
		log.Warn().Err(err).Str("kind", string(state.opts.Kind)).Msg("[CROSSSEED-SEARCH] Failed to check the instances at the search limit")
	}
	s.rejoinAnswered(ctx, state)
	waiting := 0
	for _, source := range state.sources {
		if source.blocked {
			continue
		}
		sourceWaiting := s.countWaitingTorrents(ctx, state, source)
		s.searchMu.Lock()
		source.status.WaitingTorrents = sourceWaiting
		s.searchMu.Unlock()
		waiting += sourceWaiting
	}
	if waiting == 0 {
		return
	}
	torrents := "torrents wait"
	if waiting == 1 {
		torrents = "torrent waits"
	}
	msg := fmt.Sprintf("Stopped at the limit of %d searches. %d %s for the next run.", state.opts.ScheduleMaxSearches, waiting, torrents)
	s.searchMu.Lock()
	state.run.WaitingTorrents = waiting
	state.run.Message = &msg
	s.searchMu.Unlock()
}

func (s *Service) countWaitingTorrents(ctx context.Context, state *searchRunState, source *searchSource) int {
	waiting := 0
	for _, torrent := range slices.Concat(source.queue[source.index:], source.movedToRepeats) {
		if skip, err := s.shouldSkipCandidate(ctx, state, searchCandidate{source, torrent}); err == nil && !skip {
			waiting++
		}
	}
	return waiting
}

func addRunError(run *models.CrossSeedSearchRun, msg string) {
	if run.ErrorMessage != nil {
		msg = *run.ErrorMessage + "; " + msg
	}
	run.ErrorMessage = &msg
}

func (state *searchRunState) allCandidatesFailed() bool {
	return state.lastCandidateErr != nil && state.run.Processed > 0 && state.run.TorrentsFailed >= state.run.Processed
}

func (s *Service) finalizeSearchRun(state *searchRunState, canceled bool) {
	turnErr := s.saveTurns(context.Background(), state)
	completed := time.Now().UTC()
	s.searchMu.Lock()
	state.run.CompletedAt = &completed
	if canceled && state.lastError == nil {
		state.run.Status = models.CrossSeedSearchRunStatusCanceled
		msg := "search run canceled"
		state.run.ErrorMessage = &msg
	} else if state.lastError != nil {
		state.run.Status = models.CrossSeedSearchRunStatusFailed
		errMsg := state.lastError.Error()
		state.run.ErrorMessage = &errMsg
	} else if state.allCandidatesFailed() {
		state.run.Status = models.CrossSeedSearchRunStatusFailed
		errMsg := fmt.Sprintf("all %d searched candidates failed; last error: %v", state.run.Processed, state.lastCandidateErr)
		state.run.ErrorMessage = &errMsg
	} else {
		state.run.Status = models.CrossSeedSearchRunStatusSuccess
	}
	state.closeSources(canceled)
	if state.torznabErr != nil {
		addRunError(state.run, "torznab failed, only RED/OPS searched: "+state.torznabErr.Error())
	}
	if turnErr != nil {
		addRunError(state.run, "failed to save which instance the next run starts with: "+turnErr.Error())
	}
	if deniedMsg, allDenied := state.gazelleClients.deniedMessage(); deniedMsg != "" {
		addRunError(state.run, deniedMsg)
		if allDenied && !state.torznabSearched && (state.run.Status == models.CrossSeedSearchRunStatusSuccess || state.run.Status == models.CrossSeedSearchRunStatusPartial) {
			state.run.Status = models.CrossSeedSearchRunStatusFailed
		}
	}
	if s.searchState == state {
		s.searchState.currentCandidate = nil
	}
	state.run.Sources = state.sourceStatuses()
	s.searchMu.Unlock()

	state.history.Close(context.Background())
	if state.opts.combined() {
		s.endCombinedRun(context.Background(), state)
	} else if err := s.updateSearchRunWithRetry(context.Background(), state.run); err != nil {
		log.Warn().Err(err).Msg("failed to persist search run state")
	}
	s.settleOutageAlerts(context.Background(), state)

	s.searchMu.Lock()
	if s.searchState == state {
		s.searchState = nil
		s.searchCancel = nil
	}
	s.searchMu.Unlock()

	s.notifySearchRun(context.Background(), state, canceled)
	s.wakeLibrarySchedule()

	s.activityPublisher.Publish(activity.Event{Kind: activity.KindCrossSeedSearch, InstanceID: state.run.InstanceID})
}

func dedupCacheKey(instanceID int, torrents []*qbt.Torrent) string {
	n := len(torrents)
	if n == 0 {
		return fmt.Sprintf("dedup:%d:0:0", instanceID)
	}

	var sig uint64
	for i := range torrents {
		sig ^= xxhash.Sum64String(torrents[i].Hash)
	}

	return fmt.Sprintf("dedup:%d:%d:%x", instanceID, n, sig)
}

func (s *Service) deduplicateSourceTorrents(ctx context.Context, instanceID int, torrents []*qbt.Torrent) ([]*qbt.Torrent, map[string][]string) {
	if len(torrents) <= 1 {
		return torrents, map[string][]string{}
	}

	cacheKey := dedupCacheKey(instanceID, torrents)
	if entry, ok := s.dedupCache.Get(cacheKey); ok && entry != nil {
		log.Debug().
			Int("instanceID", instanceID).
			Int("cachedCount", len(entry.deduplicated)).
			Msg("[CROSSSEED-DEDUP] Using cached deduplication result")
		return entry.deduplicated, entry.duplicateHashes
	}

	type torrentWithRelease struct {
		torrent   *qbt.Torrent
		read      namedRelease
		titleKeys []string
	}

	reads := s.readLocalTorrents(ctx, instanceID, func(yield func(*qbt.Torrent) bool) {
		for _, torrent := range torrents {
			if !yield(torrent) {
				return
			}
		}
	})
	m := s.matcher()
	parsed := make([]torrentWithRelease, 0, len(torrents))
	for _, torrent := range torrents {
		read := reads.read(m, instanceID, torrent)
		parsed = append(parsed, torrentWithRelease{torrent: torrent, read: read, titleKeys: m.titleKeys(read)})
	}

	type contentGroup struct {
		representativeIdx int
		duplicates        []string
		members           []int
	}

	buckets := make(map[titleEpisodeKey][]int, len(parsed))
	groupOf := make([]int, len(parsed))
	groups := make([]*contentGroup, 0, len(parsed))
	hasRootCache := make(map[string]bool)
	var candidates []int

	for i := range parsed {
		current := &parsed[i]
		ep := current.read.release.Episode
		curSeries := current.read.release.Series
		curDate := releaseDate(current.read.release)
		otherDate := 0
		if curDate == 0 {
			otherDate = anyDate
		}

		candidates = candidates[:0]
		for _, title := range current.titleKeys {
			for _, date := range [2]int{curDate, otherDate} {
				candidates = append(candidates, buckets[titleEpisodeKey{title: title, episode: ep, date: date}]...)
			}
		}
		slices.Sort(candidates)
		candidates = slices.Compact(candidates)

		foundGroup := -1
		for _, j := range candidates {
			candidate := &parsed[j]
			if curSeries > 0 && candidate.read.release.Series > 0 && curSeries != candidate.read.release.Series {
				continue
			}
			if m.matchVerdict(current.read, candidate.read, matchEvidence{}, matchPolicy{SkipSizeCheck: true}).Matched {
				foundGroup = groupOf[j]
				break
			}
		}

		for _, title := range current.titleKeys {
			key := titleEpisodeKey{title: title, episode: ep, date: curDate}
			buckets[key] = append(buckets[key], i)
			if curDate != 0 {
				key.date = anyDate
				buckets[key] = append(buckets[key], i)
			}
		}
		if foundGroup == -1 {
			groupOf[i] = len(groups)
			groups = append(groups, &contentGroup{
				representativeIdx: i,
				members:           []int{i},
			})
			continue
		}

		groupOf[i] = foundGroup
		groups[foundGroup].members = append(groups[foundGroup].members, i)
	}

	var contested []string
	for _, group := range groups {
		if len(group.members) < 2 {
			continue
		}
		for _, idx := range group.members {
			contested = append(contested, parsed[idx].torrent.Hash)
		}
	}

	if len(contested) > 0 {
		filesMap, err := s.syncManager.GetTorrentFilesBatch(ctx, instanceID, contested, qbittorrent.FileListRead{})
		if err != nil {
			log.Warn().Err(err).Int("instanceID", instanceID).Msg("Failed to batch fetch torrent files for deduplication")
		}
		for _, hash := range contested {
			hasRootCache[hash] = detectCommonRoot(filesMap[hash]) != ""
		}
	}

	for _, group := range groups {
		for _, idx := range group.members[1:] {
			rep, current := &parsed[group.representativeIdx], &parsed[idx]
			repHasRoot := hasRootCache[rep.torrent.Hash]
			currentHasRoot := hasRootCache[current.torrent.Hash]

			promoteCurrent := (currentHasRoot && !repHasRoot) ||
				(currentHasRoot == repHasRoot && current.torrent.AddedOn < rep.torrent.AddedOn)

			if promoteCurrent {
				group.duplicates = append(group.duplicates, rep.torrent.Hash)
				group.representativeIdx = idx
			} else {
				group.duplicates = append(group.duplicates, current.torrent.Hash)
			}
		}
	}

	deduplicated := make([]*qbt.Torrent, 0, len(groups))
	totalDuplicates := 0

	for _, group := range groups {
		rep := &parsed[group.representativeIdx]
		deduplicated = append(deduplicated, rep.torrent)
		if len(group.duplicates) > 0 {
			totalDuplicates += len(group.duplicates)
			log.Trace().
				Str("representative", rep.torrent.Name).
				Str("representativeHash", rep.torrent.Hash).
				Bool("representativeHasRootFolder", hasRootCache[rep.torrent.Hash]).
				Int64("addedOn", rep.torrent.AddedOn).
				Int("duplicateCount", len(group.duplicates)).
				Strs("duplicateHashes", group.duplicates).
				Msg("[CROSSSEED-DEDUP] Grouped duplicate content, keeping preferred representative")
		}
	}

	log.Debug().
		Int("originalCount", len(torrents)).
		Int("deduplicatedCount", len(deduplicated)).
		Int("duplicatesRemoved", totalDuplicates).
		Int("uniqueContentGroups", len(groups)).
		Msg("[CROSSSEED-DEDUP] Source torrent deduplication completed")

	duplicateMap := make(map[string][]string, len(groups))
	for _, group := range groups {
		if len(group.duplicates) == 0 {
			continue
		}
		rep := &parsed[group.representativeIdx]
		duplicateMap[rep.torrent.Hash] = append([]string(nil), group.duplicates...)
	}

	s.dedupCache.Set(cacheKey, &dedupCacheEntry{
		deduplicated:    deduplicated,
		duplicateHashes: duplicateMap,
	}, ttlcache.DefaultTTL)

	return deduplicated, duplicateMap
}

func (s *Service) propagateDuplicateSearchHistory(ctx context.Context, candidate searchCandidate, processedAt time.Time, coveredIndexerIDs []int, gazelleStamped bool) {
	if s.automationStore == nil {
		return
	}

	source := candidate.source
	for _, dupHash := range source.duplicateHashes[candidate.torrent.Hash] {
		if strings.TrimSpace(dupHash) == "" {
			continue
		}
		if gazelleStamped {
			if err := s.automationStore.UpsertSearchHistory(ctx, source.instanceID, dupHash, processedAt); err != nil {
				log.Debug().
					Err(err).
					Str("hash", dupHash).
					Msg("failed to propagate search history to duplicate torrent")
			}
		}
		if err := s.automationStore.UpsertIndexerSearchHistory(ctx, source.instanceID, dupHash, coveredIndexerIDs, processedAt); err != nil {
			log.Debug().
				Err(err).
				Str("hash", dupHash).
				Msg("failed to propagate indexer search history to duplicate torrent")
		}
	}
}

func (s *Service) duplicateGazelleSites(torrents []*qbt.Torrent, duplicates map[string][]string) map[string][]string {
	representativeOf := make(map[string]string)
	for representative, hashes := range duplicates {
		for _, hash := range hashes {
			representativeOf[hash] = representative
		}
	}
	sites := make(map[string][]string)
	for _, torrent := range torrents {
		representative, ok := representativeOf[torrent.Hash]
		if !ok {
			continue
		}
		if site, ok := s.detectGazelleSourceSite(torrent); ok && !slices.Contains(sites[representative], site) {
			sites[representative] = append(sites[representative], site)
		}
	}
	return sites
}

func (s *Service) refreshSearchQueue(ctx context.Context, state *searchRunState) error {
	if state.sources == nil {
		s.searchMu.Lock()
		state.sources, state.clients = state.opts.newSources(), s.newClientChecks()
		s.searchMu.Unlock()
	}
	if !state.opts.combined() {
		for _, source := range state.sources {
			if err := s.loadSource(ctx, state, source); err != nil {
				return err
			}
		}
	}
	return s.openTurns(ctx, state)
}

func (s *Service) loadSource(ctx context.Context, state *searchRunState, source *searchSource) error {
	totalEligible, err := s.fillSearchSource(ctx, state, source)
	if err != nil {
		return err
	}
	source.loaded = true
	s.searchMu.Lock()
	source.status.TotalTorrents = totalEligible
	state.run.TotalTorrents = 0
	for _, loaded := range state.sources {
		state.run.TotalTorrents += loaded.status.TotalTorrents
	}
	s.searchMu.Unlock()
	s.persistSearchRun(ctx, state)
	return nil
}

var errListTorrents = errors.New("list torrents")

func (s *Service) fillSearchSource(ctx context.Context, state *searchRunState, source *searchSource) (int, error) {
	instanceID := source.instanceID
	queueStart := time.Now()
	log.Info().Int("instanceID", instanceID).Str("kind", string(state.opts.Kind)).Msg("[CROSSSEED-SEARCH] Building search queue")

	var filterOpts qbittorrent.TorrentRefFilter

	if len(state.opts.Categories) == 1 {
		filterOpts.Category = state.opts.Categories[0]
	}

	if len(state.opts.Tags) == 1 {
		filterOpts.Tag = state.opts.Tags[0]
	}

	torrents, err := s.syncManager.GetTorrentRefs(ctx, instanceID, filterOpts)
	if err != nil {
		return 0, fmt.Errorf("%w: %w", errListTorrents, err)
	}

	if s.gate.recoverErrored {
		if err := recoverErroredTorrents(ctx, s.syncManager, instanceID, torrents); err != nil {
			log.Warn().Err(err).Int("instanceID", instanceID).Str("kind", string(state.opts.Kind)).Msg("Failed to recover some errored torrents")
		}
	}

	gate := s.sourceGate()
	filtered := make([]*qbt.Torrent, 0, len(torrents))
	for _, torrent := range torrents {
		if answer := gate.check(instanceID, torrent, state.opts.sourceFilter); answer == sourcePass || answer == sourceMovingOrChecking {
			filtered = append(filtered, torrent)
		}
	}

	deduplicated, duplicates := s.deduplicateSourceTorrents(ctx, instanceID, filtered)

	if len(state.opts.SpecificHashes) > 0 {
		hashSet := make(map[string]bool, len(state.opts.SpecificHashes))
		for _, h := range state.opts.SpecificHashes {
			hashSet[normalizeUpperTrim(h)] = true
		}
		specific := make([]*qbt.Torrent, 0, len(deduplicated))
		for _, torrent := range deduplicated {
			if hashSet[normalizeUpperTrim(torrent.Hash)] {
				specific = append(specific, torrent)
			}
		}
		deduplicated = specific
	}

	searchable := deduplicated
	if state.opts.SkipIndividualEpisodes {
		searchable = slices.DeleteFunc(slices.Clone(deduplicated), func(t *qbt.Torrent) bool {
			return isTVEpisode(s.releaseCache.Parse(t.Name))
		})
		log.Info().
			Int("instanceID", instanceID).
			Str("kind", string(state.opts.Kind)).
			Int("excludedEpisodes", len(deduplicated)-len(searchable)).
			Msg("[CROSSSEED-SEARCH] Skipping individual episode searches for this run")
	}

	queue := searchable
	scheduled := state.opts.Kind == models.CrossSeedSearchRunKindScheduled
	var copyAddedOn map[string]int64
	if scheduled {
		copyAddedOn = newestCopyAddedOn(filtered, duplicates)
	}
	if state.opts.EnsembleSeasonSearch {
		packSource := torrents
		if filterOpts.Category != "" || filterOpts.Tag != "" {
			if all, allErr := s.syncManager.GetTorrentRefs(ctx, instanceID, qbittorrent.TorrentRefFilter{}); allErr == nil {
				packSource = all
			} else {
				log.Warn().Err(allErr).Int("instanceID", instanceID).Str("kind", string(state.opts.Kind)).Msg("Failed to list all torrents for ensemble pack suppression; using run-scoped list")
			}
		}
		if virtual := s.buildEnsembleSeasonCandidates(ctx, instanceID, deduplicated, packSource, copyAddedOn); len(virtual) > 0 {
			queue = slices.Concat(searchable, virtual)
		}
	}
	if scheduled {
		queue = scheduledSearchQueue(queue, copyAddedOn, state.opts.ScheduleMaxAgeDays, time.Now())
	}
	source.matched = len(filtered) > 0
	source.queue = queue
	source.skipCache = make(map[string]bool, len(queue))
	source.staleWork = make(map[string]candidateStaleWork, len(queue))
	source.duplicateHashes = duplicates
	source.duplicateSourceSites = s.duplicateGazelleSites(filtered, duplicates)

	if s.automationStore != nil && len(queue) > 0 && (len(state.opts.SpecificHashes) == 0 || len(queue) > 10) {
		snapshot, err := s.loadSearchHistorySnapshot(ctx, state, source)
		if err != nil {
			return 0, fmt.Errorf("load search history: %w", err)
		}
		source.historySnapshot = snapshot
		defer func() { source.historySnapshot = nil }()
	}

	totalEligible := 0
	for _, torrent := range queue {
		skip, err := s.shouldSkipCandidate(ctx, state, searchCandidate{source, torrent})
		if err != nil {
			return 0, fmt.Errorf("evaluate search candidate %s: %w", torrent.Hash, err)
		}
		if !skip {
			totalEligible++
		}
	}
	if scheduled {
		if state.opts.combined() {
			source.newestFirst = make(map[string]int, len(queue))
			for at, torrent := range queue {
				source.newestFirst[torrent.Hash] = at
			}
		}
		unsearched := func(t *qbt.Torrent) bool {
			return source.staleWork[t.Hash].unsearched()
		}
		slices.SortStableFunc(queue, func(a, b *qbt.Torrent) int {
			switch ua, ub := unsearched(a), unsearched(b); {
			case ua == ub:
				return 0
			case ua:
				return -1
			default:
				return 1
			}
		})
		source.firstSearches = len(queue)
		if repeat := slices.IndexFunc(queue, func(t *qbt.Torrent) bool { return !unsearched(t) }); repeat >= 0 {
			source.firstSearches = repeat
		}
	}

	log.Info().
		Int("instanceID", instanceID).
		Str("kind", string(state.opts.Kind)).
		Int("queued", len(queue)).
		Int("due", totalEligible).
		Dur("took", time.Since(queueStart)).
		Msg("[CROSSSEED-SEARCH] Search queue ready")

	return totalEligible, nil
}

func scheduledSearchQueue(queue []*qbt.Torrent, groupAddedOn map[string]int64, maxAgeDays int, now time.Time) []*qbt.Torrent {
	addedOn := func(t *qbt.Torrent) int64 { return max(t.AddedOn, groupAddedOn[t.Hash]) }
	scheduled := slices.Clone(queue)
	if maxAgeDays > 0 {
		cutoff := now.Add(-time.Duration(maxAgeDays) * 24 * time.Hour).Unix()
		scheduled = slices.DeleteFunc(scheduled, func(t *qbt.Torrent) bool { return addedOn(t) < cutoff })
	}
	slices.SortStableFunc(scheduled, func(a, b *qbt.Torrent) int { return cmp.Compare(addedOn(b), addedOn(a)) })
	return scheduled
}

func newestCopyAddedOn(torrents []*qbt.Torrent, duplicates map[string][]string) map[string]int64 {
	if len(duplicates) == 0 {
		return nil
	}
	added := make(map[string]int64, len(torrents))
	for _, t := range torrents {
		added[t.Hash] = t.AddedOn
	}
	newest := make(map[string]int64, len(duplicates))
	for representative, copies := range duplicates {
		n := added[representative]
		for _, h := range copies {
			n = max(n, added[h])
		}
		newest[representative] = n
	}
	return newest
}

func (s *Service) nextSearchCandidate(ctx context.Context, state *searchRunState, source *searchSource) (searchCandidate, bool, error) {
	for {
		if source.index >= source.queueEnd(state.queue) {
			return searchCandidate{}, false, nil
		}

		candidate := searchCandidate{source, source.queue[source.index]}
		source.index++

		skip, err := s.shouldSkipCandidate(ctx, state, candidate)
		if err != nil {
			return searchCandidate{}, false, err
		}
		if skip {
			continue
		}
		return candidate, true, nil
	}
}

func (s *Service) shouldSkipCandidate(ctx context.Context, state *searchRunState, candidate searchCandidate) (bool, error) {
	source, torrent := candidate.source, candidate.torrent
	if torrent == nil {
		return true, nil
	}

	cacheKey := torrent.Hash
	if cacheKey != "" && source.skipCache != nil {
		if cached, ok := source.skipCache[cacheKey]; ok {
			return cached, nil
		}
	}

	if torrent.Hash == "" {
		if cacheKey != "" && source.skipCache != nil {
			source.skipCache[cacheKey] = true
		}
		return true, nil
	}

	if state != nil && state.gazelleOnly() {
		if s.gazelleTargetsSeeded(ctx, source.instanceID, torrent) {
			if cacheKey != "" && source.skipCache != nil {
				source.skipCache[cacheKey] = true
			}
			return true, nil
		}
	}

	if s.automationStore == nil {
		if cacheKey != "" && source.skipCache != nil {
			source.skipCache[cacheKey] = false
		}
		return false, nil
	}

	if strings.Contains(torrent.Hash, ":") {
		last, found, err := s.getSearchHistory(ctx, source, torrent.Hash)
		if err != nil {
			return false, err
		}
		cooldown := time.Duration(state.opts.CooldownMinutes) * time.Minute
		skip := found && cooldown > 0 && time.Since(last) < cooldown
		if !skip && cacheKey != "" && source.staleWork != nil {
			source.staleWork[cacheKey] = candidateStaleWork{newToIndexer: !found}
		}
		if cacheKey != "" && source.skipCache != nil {
			source.skipCache[cacheKey] = skip
		}
		return skip, nil
	}

	work, err := s.staleSearchWork(ctx, state, candidate)
	if err != nil {
		return false, err
	}
	skip := len(work.indexerIDs) == 0 && !work.gazelle
	if !skip && cacheKey != "" && source.staleWork != nil {
		source.staleWork[cacheKey] = work
	}
	if cacheKey != "" && source.skipCache != nil {
		source.skipCache[cacheKey] = skip
	}
	return skip, nil
}

func (s *Service) staleSearchWork(ctx context.Context, state *searchRunState, candidate searchCandidate) (candidateStaleWork, error) {
	source, torrent := candidate.source, candidate.torrent
	cooldown := time.Duration(state.opts.CooldownMinutes) * time.Minute
	tooOld := false
	if state.opts.MaxAddedAgeDays > 0 && torrent.AddedOn > 0 {
		tooOld = time.Since(time.Unix(torrent.AddedOn, 0)) > time.Duration(state.opts.MaxAddedAgeDays)*24*time.Hour
	}
	var work candidateStaleWork
	due := func(last time.Time, found bool) bool {
		if !found {
			return true
		}
		if tooOld || (cooldown > 0 && time.Since(last) < cooldown) {
			return false
		}
		work.searched = true
		return true
	}

	dups := source.duplicateHashes[torrent.Hash]
	requested := state.resolvedTorznabIndexerIDs
	if len(requested) > 0 {
		history, err := s.newestIndexerSearchHistory(ctx, source, torrent.Hash, dups)
		if err != nil {
			return candidateStaleWork{}, err
		}
		for _, id := range requested {
			last, found := history[id]
			if due(last, found) {
				work.indexerIDs = append(work.indexerIDs, id)
			}
			work.newToIndexer = work.newToIndexer || !found
		}
	}

	if state.sitePick().asksGazelle(state.gazelleClients.hosts()) {
		last, found, err := s.newestSearchHistory(ctx, source, torrent.Hash, dups)
		if err != nil {
			return candidateStaleWork{}, err
		}
		work.gazelle = due(last, found)
		work.newToRedOps = !found
	}
	return work, nil
}

func (state *searchRunState) scopeFacts(candidate searchCandidate) searchScopeFacts {
	source, torrent := candidate.source, candidate.torrent
	staleWork, hasStaleWork := source.staleWork[torrent.Hash]
	var cooldownIndexerIDs []int
	if hasStaleWork {
		cooldownIndexerIDs = subtractInts(state.resolvedTorznabIndexerIDs, staleWork.indexerIDs)
	}
	facts := searchScopeFacts{
		gazelleOnly:          state.gazelleOnly(),
		cooldownIndexerIDs:   cooldownIndexerIDs,
		skipGazelle:          hasStaleWork && !staleWork.gazelle,
		gazelleOff:           state.gazelleClients.disabled(),
		gazelleKeys:          state.gazelleClients.hosts(),
		duplicateSourceSites: source.duplicateSourceSites[torrent.Hash],
		reuseLocalChecks:     source.firstSearch.gazelle,
		firstSearchErr:       source.firstSearch.err,
	}
	if checked := source.firstSearch.contentFilter; checked != nil {
		facts.contentFilter, facts.reuseContentFilter = *checked, true
	}
	return facts
}

func (s *Service) processSearchCandidate(ctx context.Context, state *searchRunState, candidate searchCandidate) (bool, error) {
	source, torrent := candidate.source, candidate.torrent
	state.unfinished = source
	s.searchMu.Lock()
	state.run.Processed++
	source.status.Processed++
	s.searchMu.Unlock()
	processedAt := time.Now().UTC()

	if isEnsembleSeasonCandidate(torrent.Hash) {
		return s.processEnsembleSeasonCandidate(ctx, state, candidate, processedAt)
	}

	staleWork, hasStaleWork := source.staleWork[torrent.Hash]
	scope := s.collectSearchScope(ctx, source.instanceID, torrent, state.sitePick(), state.scopeFacts(candidate))
	if s.skipRefusedSource(ctx, state, candidate, scope.err, processedAt) {
		return false, nil
	}
	if scope.err != nil {
		if s.deferCandidate(ctx, state, candidate, true) {
			return false, nil
		}
		s.appendSearchResult(ctx, state, source, candidateResult(torrent, runresult.SearchFailed, scope.err.Error(), processedAt))
		s.finishSearchCandidate(ctx, state, source, 0, true)
		return false, scope.err
	}
	if scope.torznabErr != nil {
		state.torznabErr = scope.torznabErr
	}

	var staleExcludedIndexerIDs []int
	if hasStaleWork && scope.torznabErr == nil {
		staleExcludedIndexerIDs = subtractInts(staleWork.indexerIDs, scope.torznabIndexerIDs)
	}

	if len(scope.torznabIndexerIDs) == 0 && !scope.asksGazelle() {
		s.recordGazelleLookups(state, source, scope.gazelle)
		s.stampSearchHistory(ctx, candidate, processedAt, staleExcludedIndexerIDs, scope.gazelle, scope.gazelleKeyMissing)
		s.appendSearchResult(ctx, state, source, candidateResult(torrent, runresult.NoSite, scope.noSiteDetail(), processedAt))
		s.finishSearchCandidate(ctx, state, source, 0, false)
		return false, nil
	}

	if err := s.waitOutGazelleCooldowns(ctx, state, scope.gazelleHosts()); err != nil {
		return false, err
	}

	if s.deferCandidate(ctx, state, candidate, false) {
		return false, nil
	}

	searchCtx := jackett.WithSearchPriority(ctx, jackett.RateLimitPriorityBackground)
	searchResp, err := s.searchTorrentMatches(searchCtx, source.instanceID, torrent.Hash, TorrentSearchOptions{
		FindIndividualEpisodes: state.opts.findIndividualEpisodes,
		RescueTitleMismatches:  state.opts.RescueTitleMismatches,
	}, scope, state.gazelleClients)
	if s.skipRefusedSource(ctx, state, candidate, err, processedAt) {
		return false, nil
	}
	var lookups []GazelleLookup
	canceled := ctx.Err() != nil
	delayAfterCandidate := false
	coveredIndexerIDs := staleExcludedIndexerIDs
	if searchResp != nil {
		lookups = searchResp.GazelleLookups
		delayAfterCandidate = searchResp.torznabRequested || gazelleRequestsSent(lookups)
		state.torznabSearched = state.torznabSearched || searchResp.TorznabAnswered
		if searchResp.torznabErr != nil {
			state.torznabErr = searchResp.torznabErr
		}
		coveredIndexerIDs = append(coveredIndexerIDs, searchResp.CoveredIndexerIDs...)
	}
	if err != nil && !canceled && !delayAfterCandidate && s.deferCandidate(ctx, state, candidate, true) {
		return false, nil
	}
	source.searched = source.searched || delayAfterCandidate
	if !canceled {
		s.recordGazelleLookups(state, source, lookups)
	}
	s.stampSearchHistory(ctx, candidate, processedAt, coveredIndexerIDs, lookups, scope.gazelleKeyMissing)
	gazelleFailed := false
	for _, l := range lookups {
		if l.Status == GazelleFailed && !canceled {
			gazelleFailed = true
			failed := candidateResult(torrent, runresult.SearchFailed, gazelleReasonText(l), processedAt)
			failed.IndexerName = l.Name
			s.appendSearchResult(ctx, state, source, failed)
		}
	}
	if err != nil {
		if ctx.Err() != nil {
			return delayAfterCandidate, ctx.Err()
		}
		if errors.Is(err, context.DeadlineExceeded) {
			s.appendSearchResult(ctx, state, source, candidateResult(torrent, runresult.SearchTimedOut, err.Error(), processedAt))
			s.finishSearchCandidate(ctx, state, source, 0, false)
			return delayAfterCandidate, nil
		}
		s.appendSearchResult(ctx, state, source, candidateResult(torrent, runresult.SearchFailed, err.Error(), processedAt))
		s.finishSearchCandidate(ctx, state, source, 0, true)
		return delayAfterCandidate, err
	}

	if len(searchResp.Results) == 0 {
		if !gazelleFailed {
			s.appendSearchResult(ctx, state, source, candidateResult(torrent, runresult.NoMatch, searchResp.noMatchDetail(), processedAt))
		}
		s.finishSearchCandidate(ctx, state, source, 0, false)
		return delayAfterCandidate, nil
	}

	if searchResp.Partial {
		log.Debug().
			Str("torrentHash", torrent.Hash).
			Int("matches", len(searchResp.Results)).
			Msg("[CROSSSEED-SEARCH-AUTO] Search returned partial results before timeout")
	}

	defaults := state.applyDefaults()
	entries, err := s.applySourceSearchResults(ctx, source.instanceID, torrent, searchResp, defaults, processedAt)
	counts := countSourceApplyEntries(entries)
	s.searchMu.Lock()
	state.run.CrossSeedsAdded += counts.added
	source.status.CrossSeedsAdded += counts.added
	s.searchMu.Unlock()
	for _, entry := range entries {
		s.appendSearchAttempt(ctx, state, source, entry.result, entry.recheck)
	}
	failed := err != nil || counts.firstErr != nil
	s.noteApply(source, defaults.linkedReads, failed)
	s.finishSearchCandidate(ctx, state, source, counts.added, failed)
	if err != nil {
		return delayAfterCandidate, err
	}
	if counts.added > 0 || !failed {
		return delayAfterCandidate, nil
	}
	return delayAfterCandidate, fmt.Errorf("cross-seed matches failed: %w", counts.firstErr)
}

func (s *Service) stampSearchHistory(ctx context.Context, candidate searchCandidate, processedAt time.Time, coveredIndexerIDs []int, lookups []GazelleLookup, gazelleKeyMissing bool) {
	if s.automationStore == nil {
		return
	}
	gazelleStamped := s.stampTorrentSearchHistory(ctx, candidate.source.instanceID, candidate.torrent.Hash, processedAt, coveredIndexerIDs, lookups, gazelleKeyMissing)
	s.propagateDuplicateSearchHistory(ctx, candidate, processedAt, coveredIndexerIDs, gazelleStamped)
}

func (s *Service) stampTorrentSearchHistory(ctx context.Context, instanceID int, hash string, processedAt time.Time, coveredIndexerIDs []int, lookups []GazelleLookup, gazelleKeyMissing bool) bool {
	gazelleStamped := gazelleCooldownDue(lookups, gazelleKeyMissing)
	if gazelleStamped {
		if histErr := s.automationStore.UpsertSearchHistory(ctx, instanceID, hash, processedAt); histErr != nil {
			log.Debug().Err(histErr).Msg("failed to update search history")
		}
	}
	if histErr := s.automationStore.UpsertIndexerSearchHistory(ctx, instanceID, hash, coveredIndexerIDs, processedAt); histErr != nil {
		log.Debug().Err(histErr).Msg("failed to update indexer search history")
	}
	return gazelleStamped
}

func (s *Service) recordGazelleLookups(state *searchRunState, source *searchSource, lookups []GazelleLookup) {
	if len(lookups) == 0 {
		return
	}
	s.searchMu.Lock()
	defer s.searchMu.Unlock()
	state.run.GazelleSummary = addGazelleLookups(state.run.GazelleSummary, lookups)
	if state.opts.combined() {
		source.status.GazelleSummary = addGazelleLookups(source.status.GazelleSummary, lookups)
	}
}

func addGazelleLookups(summary []models.CrossSeedGazelleSiteSummary, lookups []GazelleLookup) []models.CrossSeedGazelleSiteSummary {
	for _, l := range lookups {
		i := slices.IndexFunc(summary, func(site models.CrossSeedGazelleSiteSummary) bool { return site.Site == l.Site })
		if i < 0 {
			summary = append(summary, models.CrossSeedGazelleSiteSummary{Site: l.Site, Name: l.ShortName})
			i = len(summary) - 1
		}
		site := &summary[i]
		if l.sent {
			site.Asked++
		}
		switch l.Status {
		case GazelleMatch:
			site.Matched++
		case GazelleNoMatch:
		case GazelleFailed:
			site.Failed++
		default:
			if site.NotAsked == nil {
				site.NotAsked = map[string]int{}
			}
			site.NotAsked[string(l.Reason)]++
		}
	}
	return summary
}

func (s *Service) gazelleTargetsSeeded(ctx context.Context, instanceID int, torrent *qbt.Torrent) bool {
	sourceSite, isGazelleSource := s.detectGazelleSourceSite(torrent)
	if !isGazelleSource {
		return false
	}
	var torrentBytes []byte
	for _, site := range gazellemusic.Sites() {
		if site.Host == sourceSite {
			continue
		}
		if torrentBytes == nil {
			exported, _, _, err := s.syncManager.ExportTorrent(ctx, instanceID, torrent.Hash)
			if err != nil || len(exported) == 0 {
				return false
			}
			torrentBytes = exported
		}
		hashes, err := site.TargetHashes(torrentBytes)
		if err != nil {
			return false
		}
		if _, exists, err := s.syncManager.HasTorrentByAnyHash(ctx, instanceID, hashes); err != nil || !exists {
			return false
		}
	}
	return true
}

func (s *Service) skipRefusedSource(ctx context.Context, state *searchRunState, candidate searchCandidate, err error, processedAt time.Time) bool {
	refusal := sourceTurnRefusal(err)
	if refusal == nil {
		return false
	}
	source, torrent := candidate.source, candidate.torrent
	s.appendSearchResult(ctx, state, source, candidateResult(torrent, runresult.SourceRefused, refusal.Error(), processedAt))
	s.finishSearchCandidate(ctx, state, source, 0, false)
	return true
}

func (s *Service) finishSearchCandidate(ctx context.Context, state *searchRunState, source *searchSource, crossSeedsAdded int, failed bool) {
	s.searchMu.Lock()
	switch {
	case crossSeedsAdded > 0:
		state.run.TorrentsWithCrossSeeds++
		source.status.TorrentsWithCrossSeeds++
	case failed:
		state.run.TorrentsFailed++
		source.status.TorrentsFailed++
	default:
		state.run.TorrentsSkipped++
		source.status.TorrentsSkipped++
	}
	s.searchMu.Unlock()
	if !failed || ctx.Err() == nil {
		state.unfinished = nil
	}
	if state.opts.combined() {
		s.completeSources(state, state.unfinished)
	}
	s.persistSearchRun(ctx, state)
}

func (s *Service) reportIndexerOutcomes(jobID uint64, indexerAdds, indexerFails map[int]int) {
	if jobID == 0 {
		return
	}

	allIndexers := make(map[int]struct{})
	for id := range indexerAdds {
		allIndexers[id] = struct{}{}
	}
	for id := range indexerFails {
		allIndexers[id] = struct{}{}
	}

	for indexerID := range allIndexers {
		if indexerID <= 0 {
			continue
		}
		addCount := indexerAdds[indexerID]
		failCount := indexerFails[indexerID]

		if addCount > 0 {
			s.jackettService.ReportIndexerOutcome(jobID, indexerID, "added", addCount, "")
		} else if failCount > 0 {
			s.jackettService.ReportIndexerOutcome(jobID, indexerID, "failed", 0, "add failed")
		}
	}
}

type searchAttempt struct {
	models.CrossSeedSearchResult
	recheck        *runhistory.Recheck
	seasonPackHold string
}

func (s *Service) executeCrossSeedSearchAttempt(ctx context.Context, instanceID int, defaults triggerDefaults, torrent *qbt.Torrent, match TorrentSearchResult, processedAt time.Time) (*searchAttempt, error) {
	attempt := &searchAttempt{
		TorrentHash:  torrent.Hash,
		TorrentName:  torrent.Name,
		IndexerName:  match.Indexer,
		ReleaseTitle: match.Title,
		ProcessedAt:  processedAt,
	}
	result := &attempt.CrossSeedSearchResult
	if !match.SearchDecision.matchesSource(instanceID, parseHash(torrent.Hash)) {
		setSearchResultReason(result, runresult.Error, "file-evidence source binding mismatch")
		return attempt, errors.New(result.Message)
	}

	if rejection, rejected := s.contentPrefilterRejectionForHashes(instanceID, torrent.Hash, match.IndexerID, torrentSearchResultInfoHashes(match.InfoHashV1, match.InfoHashV2)); rejected {
		setSearchResultReason(result, contentPrefilterRejectedExistingStatus(rejection), contentPrefilterRejectedExistingMessage(rejection))
		log.Debug().
			Int("instanceID", instanceID).
			Str("sourceHash", torrent.Hash).
			Str("matchIndexer", match.Indexer).
			Str("matchTitle", match.Title).
			Str("rejectionReason", rejection.Reason).
			Msg("[CROSSSEED-SEARCH-AUTO] Search result failed due to prior content prefilter rejection")
		return attempt, nil
	}

	data, err := s.downloadTorrent(ctx, jackett.TorrentDownloadRequest{
		IndexerID:   match.IndexerID,
		DownloadURL: match.DownloadURL,
		GUID:        match.GUID,
		Title:       match.Title,
		Size:        match.Size,
	}, gazelleDownloadCooldownWait)
	if err != nil {
		setSearchResultReason(result, runresult.DownloadFailed, fmt.Sprintf("download failed: %v", err))
		return attempt, fmt.Errorf("download failed: %w", err)
	}

	request := defaults.request(base64.StdEncoding.EncodeToString(data), match.Indexer)
	request.TargetInstanceIDs = []int{instanceID}
	request.SearchDecision = match.SearchDecision.bindSource(instanceID, parseHash(torrent.Hash))
	resp, err := s.injection.inject(ctx, request)
	if err != nil {
		setSearchResultReason(result, runresult.RequestFailed, fmt.Sprintf("cross-seed failed: %v", err))
		return attempt, fmt.Errorf("cross-seed failed: %w", err)
	}
	if resp.Success {
		message := extractSuccessMessage(resp.Results, match.Indexer)
		if resp.titleRescueUsed {
			message += "; verification pending"
		}
		reason := runresult.Added
		for _, added := range resp.Results {
			if added.class() == ClassAdded {
				result.InstanceID, result.InstanceName = added.InstanceID, added.InstanceName
				result.CrossSeedInstanceID, result.CrossSeedInstanceName = added.CrossSeedInstanceID, added.CrossSeedInstanceName
				reason = added.Status
				attempt.recheck = added.recheck
				break
			}
		}
		setSearchResultReason(result, reason, message)
		return attempt, nil
	}
	for _, instanceResult := range resp.Results {
		if instanceResult.CrossSeedInstanceID != 0 {
			result.CrossSeedInstanceID, result.CrossSeedInstanceName = instanceResult.CrossSeedInstanceID, instanceResult.CrossSeedInstanceName
			break
		}
	}
	if len(resp.Results) > 0 {
		result.InstanceID, result.InstanceName = resp.Results[0].InstanceID, resp.Results[0].InstanceName
	}
	if resp.seasonPackSkip != "" {
		attempt.seasonPackHold = ensembleHoldReason(resp.seasonPackHeldForGood, resp.seasonPackSkipReason == runresult.Blocked)
		setSearchResultReason(result, resp.seasonPackSkipReason, resp.seasonPackSkip)
		return attempt, nil
	}

	if rejection, rejected := s.contentPrefilterRejectionForCrossSeedResponse(instanceID, torrent.Hash, match.IndexerID, resp); rejected {
		setSearchResultReason(result, contentPrefilterRejectedExistingStatus(rejection), contentPrefilterRejectedExistingMessage(rejection))
		log.Debug().
			Int("instanceID", instanceID).
			Str("sourceHash", torrent.Hash).
			Str("matchIndexer", match.Indexer).
			Str("matchTitle", match.Title).
			Str("rejectionReason", rejection.Reason).
			Msg("[CROSSSEED-SEARCH-AUTO] Existing search result failed due to prior content prefilter rejection")
		return attempt, nil
	}

	setSearchResultReason(result, refusedReason(resp.Results), extractFailureMessage(resp.Results, match.Indexer))
	return attempt, nil
}

func extractSuccessMessage(results []InstanceCrossSeedResult, indexer string) string {
	for _, result := range results {
		if result.Success && result.partialPoolPending && strings.TrimSpace(result.Message) != "" {
			return result.Message
		}
	}
	return "added via " + indexer
}

func refusedReason(results []InstanceCrossSeedResult) runresult.Reason {
	if len(results) == 0 {
		return runresult.NoInstance
	}
	for _, result := range results {
		if class := result.class(); class != ClassExists && class != ClassSkipped {
			return result.Status
		}
	}
	return results[0].Status
}

func candidateResult(torrent *qbt.Torrent, reason runresult.Reason, detail string, processedAt time.Time) models.CrossSeedSearchResult {
	result := models.CrossSeedSearchResult{TorrentHash: torrent.Hash, TorrentName: torrent.Name, ProcessedAt: processedAt}
	setSearchResultReason(&result, reason, detail)
	return result
}

func setSearchResultReason(result *models.CrossSeedSearchResult, reason runresult.Reason, detail string) {
	result.Reason = reason.String()
	result.Message = detail
	switch reason.Class() {
	case ClassAdded:
		result.Status = models.CrossSeedSearchResultStatusAdded
	case ClassExists, ClassSkipped:
		result.Status = models.CrossSeedSearchResultStatusSkipped
	case ClassStranded, ClassFailed:
		result.Status = models.CrossSeedSearchResultStatusFailed
	}
}

func extractFailureMessage(results []InstanceCrossSeedResult, indexer string) string {
	fallback := "no instances accepted torrent via " + indexer
	if len(results) == 0 {
		return fallback
	}
	if msg := results[0].Message; msg != "" {
		return msg
	}
	if status := results[0].Status.String(); status != "" {
		return status
	}
	return fallback
}

func (s *Service) appendSearchResult(ctx context.Context, state *searchRunState, source *searchSource, result models.CrossSeedSearchResult) {
	s.appendSearchAttempt(ctx, state, source, result, nil)
}

func (s *Service) appendSearchAttempt(ctx context.Context, state *searchRunState, source *searchSource, result models.CrossSeedSearchResult, recheck *runhistory.Recheck) {
	if state.opts.combined() {
		result.InstanceID, result.InstanceName = source.instanceID, source.status.InstanceName
		source.unsavedResults = true
	}
	state.history.Add(context.WithoutCancel(ctx), runhistory.Result{
		Recheck:               recheck,
		Reason:                runresult.Parse(result.Reason),
		ReleaseTitle:          result.ReleaseTitle,
		IndexerName:           result.IndexerName,
		TorrentHash:           result.TorrentHash,
		TorrentName:           result.TorrentName,
		InstanceID:            result.InstanceID,
		InstanceName:          result.InstanceName,
		CrossSeedInstanceID:   result.CrossSeedInstanceID,
		CrossSeedInstanceName: result.CrossSeedInstanceName,
		Detail:                result.Message,
		At:                    result.ProcessedAt,
	})
	s.countSourceReason(source, result.Reason)
	if result.Status != models.CrossSeedSearchResultStatusAdded {
		return
	}
	s.searchMu.Lock()
	state.added = append(state.added, result)
	if s.searchState == state {
		state.recentResults = append(state.recentResults, result)
		if len(state.recentResults) > 10 {
			state.recentResults = state.recentResults[len(state.recentResults)-10:]
		}
	}
	s.searchMu.Unlock()
}

func (s *Service) persistSearchRun(ctx context.Context, state *searchRunState) {
	if s.automationStore == nil {
		return
	}
	ctx = context.WithoutCancel(ctx)
	if state.opts.combined() {
		s.checkpoint(ctx, state)
	} else if err := s.automationStore.UpdateSearchRunProgress(ctx, state.run); err != nil {
		log.Debug().Err(err).Msg("failed to persist search run progress")
	}
	state.history.Progressed(ctx)
}

func (s *Service) setCurrentCandidate(state *searchRunState, candidate searchCandidate) {
	torrent := candidate.torrent
	status := &SearchCandidateStatus{
		TorrentHash: torrent.Hash,
		TorrentName: torrent.Name,
		Category:    torrent.Category,
		Tags:        splitTags(torrent.Tags),
	}
	if state.opts.combined() {
		status.InstanceID = candidate.source.instanceID
	}
	s.searchMu.Lock()
	if s.searchState == state {
		state.currentCandidate = status
	}
	s.searchMu.Unlock()
}

func (s *Service) waitOutGazelleCooldowns(ctx context.Context, state *searchRunState, hosts []string) error {
	for {
		until := s.gazelleSlots.CooldownEnd(hosts)
		wait := time.Until(until)
		if wait <= 0 {
			return nil
		}
		log.Debug().Str("kind", string(state.opts.Kind)).Strs("sites", hosts).Time("until", until).Msg("[CROSSSEED-SEARCH] Waiting out a RED/OPS rate-limit cooldown before the next torrent")
		s.setNextWake(state, until)
		t := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			t.Stop()
			s.setNextWake(state, time.Time{})
			return ctx.Err()
		case <-t.C:
		}
		s.setNextWake(state, time.Time{})
	}
}

func (s *Service) setNextWake(state *searchRunState, next time.Time) {
	s.searchMu.Lock()
	if s.searchState == state {
		state.nextWake = next
	}
	s.searchMu.Unlock()
}
