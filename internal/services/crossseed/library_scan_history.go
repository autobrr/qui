// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"strings"
	"time"
)

type searchHistorySnapshot struct {
	search  map[string]time.Time
	indexer map[string]map[int]time.Time
}

func (s *Service) loadSearchHistorySnapshot(ctx context.Context, state *searchRunState, source *searchSource) (*searchHistorySnapshot, error) {
	snap := &searchHistorySnapshot{}
	if len(state.resolvedTorznabIndexerIDs) > 0 {
		indexer, err := s.automationStore.GetAllIndexerSearchHistoryForInstance(ctx, source.instanceID)
		if err != nil {
			return nil, err
		}
		snap.indexer = indexer
	}
	needSearch := state.sitePick().asksGazelle(state.gazelleClients.hosts())
	if !needSearch {
		for _, t := range source.queue {
			if t != nil && strings.Contains(t.Hash, ":") {
				needSearch = true
				break
			}
		}
	}
	if needSearch {
		search, err := s.automationStore.GetAllSearchHistoryForInstance(ctx, source.instanceID)
		if err != nil {
			return nil, err
		}
		snap.search = search
	}
	return snap, nil
}

func (s *Service) getSearchHistory(ctx context.Context, source *searchSource, hash string) (time.Time, bool, error) {
	if source.historySnapshot != nil && source.historySnapshot.search != nil {
		last, ok := source.historySnapshot.search[hash]
		return last, ok, nil
	}
	return s.automationStore.GetSearchHistory(ctx, source.instanceID, hash)
}

func (s *Service) newestIndexerSearchHistory(ctx context.Context, source *searchSource, hash string, dups []string) (map[int]time.Time, error) {
	if source.historySnapshot != nil && source.historySnapshot.indexer != nil {
		if len(dups) == 0 {
			return source.historySnapshot.indexer[hash], nil
		}
		var history map[int]time.Time
		merge := func(h string) {
			for id, last := range source.historySnapshot.indexer[h] {
				if history == nil {
					history = make(map[int]time.Time)
				}
				if last.After(history[id]) {
					history[id] = last
				}
			}
		}
		merge(hash)
		for _, dup := range dups {
			merge(dup)
		}
		return history, nil
	}
	history := map[int]time.Time{}
	mergeFromDB := func(h string) error {
		copyHistory, err := s.automationStore.GetIndexerSearchHistory(ctx, source.instanceID, h)
		if err != nil {
			return err
		}
		for id, last := range copyHistory {
			if last.After(history[id]) {
				history[id] = last
			}
		}
		return nil
	}
	if err := mergeFromDB(hash); err != nil {
		return nil, err
	}
	for _, dup := range dups {
		if err := mergeFromDB(dup); err != nil {
			return nil, err
		}
	}
	return history, nil
}

func (s *Service) newestSearchHistory(ctx context.Context, source *searchSource, hash string, dups []string) (time.Time, bool, error) {
	if source.historySnapshot != nil && source.historySnapshot.search != nil {
		newest, found := source.historySnapshot.search[hash]
		for _, dup := range dups {
			if last, ok := source.historySnapshot.search[dup]; ok && last.After(newest) {
				newest, found = last, true
			}
		}
		return newest, found, nil
	}
	newest, found, err := s.automationStore.GetSearchHistory(ctx, source.instanceID, hash)
	if err != nil {
		return time.Time{}, false, err
	}
	for _, dup := range dups {
		last, ok, err := s.automationStore.GetSearchHistory(ctx, source.instanceID, dup)
		if err != nil {
			return time.Time{}, false, err
		}
		if ok && last.After(newest) {
			newest, found = last, true
		}
	}
	return newest, found, nil
}
