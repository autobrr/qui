// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"fmt"
	"slices"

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

func (s *Service) setRunSources(state *searchRunState, sources []models.SearchRunSource) {
	s.searchMu.Lock()
	defer s.searchMu.Unlock()
	state.run.Sources = sources
}

func (s *Service) sourcesWithResults(ctx context.Context, state *searchRunState) []models.SearchRunSource {
	s.searchMu.RLock()
	sources := state.sourceStatuses()
	s.searchMu.RUnlock()
	for i := range state.run.Sources {
		saved := state.run.Sources[i].State
		if sources[i].State != saved && !sources[i].State.Open() && !state.history.Commit(ctx) {
			sources[i].State = saved
		}
	}
	return sources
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
