// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/runhistory"
)

func (s *Service) MultiInstanceLibraryScan() bool {
	return s.experimental.Enabled(experimental.MultiInstanceLibraryScan)
}

func (s *Service) countRunSources(ctx context.Context, runs []*models.CrossSeedSearchRun, instanceID int, counts map[int64]runhistory.RunCounts) error {
	var ids []int64
	for _, run := range runs {
		if len(run.Sources) > 0 {
			ids = append(ids, run.ID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	bySource, err := s.runHistory.SourceCounts(ctx, ids)
	if err != nil {
		return fmt.Errorf("count library run results by source: %w", err)
	}
	for _, run := range runs {
		for i := range run.Sources {
			source := &run.Sources[i]
			totals, counted := bySource[run.ID][source.InstanceID]
			if !counted {
				totals.ReasonCounts = runhistory.ReasonCounts{}
			}
			source.ReasonCounts = make(map[string]int)
			for _, reasons := range totals.ReasonCounts {
				for reason, count := range reasons {
					source.ReasonCounts[reason] += count
				}
			}
			if source.InstanceID == instanceID {
				counts[run.ID] = totals
				showSource(run, source)
			}
		}
	}
	return nil
}

func (s *Service) checkpoint(ctx context.Context, state *searchRunState) {
	s.searchMu.Lock()
	state.run.Sources = state.sourceStatuses()
	s.searchMu.Unlock()
	state.uncommitted = !state.history.Commit(ctx)
	if state.uncommitted {
		return
	}
	for _, source := range state.sources {
		source.unsavedResults = false
	}
}

func (s *Service) endCombinedRun(ctx context.Context, state *searchRunState) {
	if state.history.Commit(ctx) {
		return
	}
	err := s.dropUnsavedResults(ctx, state)
	if err == nil {
		err = s.updateSearchRunWithRetry(ctx, state.run)
	}
	if err != nil {
		log.Warn().Err(err).Msg("failed to persist search run state")
		s.searchMu.Lock()
		state.endUnsaved("failed to save the end of the run")
		s.searchMu.Unlock()
	}
}

func (s *Service) dropUnsavedResults(ctx context.Context, state *searchRunState) error {
	if !slices.ContainsFunc(state.sources, func(source *searchSource) bool { return source.unsavedResults }) {
		return nil
	}
	saved, err := s.automationStore.GetSearchRun(ctx, state.run.ID)
	if err != nil {
		return err
	}
	s.searchMu.Lock()
	defer s.searchMu.Unlock()
	state.keepSaved(saved)
	return nil
}

func (state *searchRunState) keepSaved(saved *models.CrossSeedSearchRun) {
	run := state.run
	run.Processed, run.TorrentsWithCrossSeeds, run.CrossSeedsAdded = saved.Processed, saved.TorrentsWithCrossSeeds, saved.CrossSeedsAdded
	run.TorrentsFailed, run.TorrentsSkipped, run.GazelleSummary = saved.TorrentsFailed, saved.TorrentsSkipped, saved.GazelleSummary
	var lost []string
	for i, source := range state.sources {
		status, last := &source.status, &saved.Sources[i]
		status.Processed, status.TorrentsWithCrossSeeds, status.CrossSeedsAdded = last.Processed, last.TorrentsWithCrossSeeds, last.CrossSeedsAdded
		status.TorrentsFailed, status.TorrentsSkipped, status.GazelleSummary = last.TorrentsFailed, last.TorrentsSkipped, last.GazelleSummary
		if !source.unsavedResults {
			continue
		}
		lost = append(lost, status.InstanceName)
		status.ReasonCounts = last.ReasonCounts
		if status.State.Finished() {
			status.State = models.SearchSourceStopped
		}
	}
	state.endUnsaved("failed to save the last results of " + strings.Join(lost, ", "))
	run.Sources = state.sourceStatuses()
}

func (state *searchRunState) endUnsaved(problem string) {
	addRunError(state.run, problem)
	state.lastError = cmp.Or(state.lastError, errors.New(problem))
	if state.run.Status != models.CrossSeedSearchRunStatusSuccess && state.run.Status != models.CrossSeedSearchRunStatusPartial {
		return
	}
	state.run.Status = models.CrossSeedSearchRunStatusFailed
	if slices.ContainsFunc(state.sources, func(source *searchSource) bool { return source.status.State.Finished() }) {
		state.run.Status = models.CrossSeedSearchRunStatusPartial
	}
}

func showSource(run *models.CrossSeedSearchRun, source *models.SearchRunSource) {
	run.TotalTorrents, run.Processed = source.TotalTorrents, source.Processed
	run.TorrentsWithCrossSeeds, run.CrossSeedsAdded = source.TorrentsWithCrossSeeds, source.CrossSeedsAdded
	run.TorrentsFailed, run.TorrentsSkipped = source.TorrentsFailed, source.TorrentsSkipped
	run.WaitingTorrents, run.GazelleSummary = source.WaitingTorrents, source.GazelleSummary
}

func scopeResults(run *models.CrossSeedSearchRun, query *runhistory.Query) bool {
	if run.InstanceID != 0 {
		only := query.SourceID
		query.SourceID = 0
		return only == 0 || only == run.InstanceID
	}
	return query.SourceID == 0 || slices.ContainsFunc(run.Sources, func(source models.SearchRunSource) bool { return source.InstanceID == query.SourceID })
}
