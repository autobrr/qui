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

func (s *Service) loadSearchHistorySnapshot(ctx context.Context, state *searchRunState) (*searchHistorySnapshot, error) {
	snap := &searchHistorySnapshot{}
	if len(state.resolvedTorznabIndexerIDs) > 0 {
		indexer, err := s.automationStore.GetAllIndexerSearchHistoryForInstance(ctx, state.opts.InstanceID)
		if err != nil {
			return nil, err
		}
		snap.indexer = indexer
	}
	needSearch := state.sitePick().asksGazelle(state.gazelleClients.hosts())
	if !needSearch {
		for _, t := range state.queue {
			if t != nil && strings.Contains(t.Hash, ":") {
				needSearch = true
				break
			}
		}
	}
	if needSearch {
		search, err := s.automationStore.GetAllSearchHistoryForInstance(ctx, state.opts.InstanceID)
		if err != nil {
			return nil, err
		}
		snap.search = search
	}
	return snap, nil
}

func (s *Service) getSearchHistory(ctx context.Context, state *searchRunState, hash string) (time.Time, bool, error) {
	if state != nil && state.historySnapshot != nil && state.historySnapshot.search != nil {
		last, ok := state.historySnapshot.search[hash]
		return last, ok, nil
	}
	return s.automationStore.GetSearchHistory(ctx, state.opts.InstanceID, hash)
}

func (s *Service) newestIndexerSearchHistory(ctx context.Context, state *searchRunState, hash string, dups []string) (map[int]time.Time, error) {
	if state != nil && state.historySnapshot != nil && state.historySnapshot.indexer != nil {
		if len(dups) == 0 {
			return state.historySnapshot.indexer[hash], nil
		}
		var history map[int]time.Time
		merge := func(h string) {
			for id, last := range state.historySnapshot.indexer[h] {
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
		copyHistory, err := s.automationStore.GetIndexerSearchHistory(ctx, state.opts.InstanceID, h)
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

func (s *Service) newestSearchHistory(ctx context.Context, state *searchRunState, hash string, dups []string) (time.Time, bool, error) {
	if state != nil && state.historySnapshot != nil && state.historySnapshot.search != nil {
		newest, found := state.historySnapshot.search[hash]
		for _, dup := range dups {
			if last, ok := state.historySnapshot.search[dup]; ok && last.After(newest) {
				newest, found = last, true
			}
		}
		return newest, found, nil
	}
	newest, found, err := s.automationStore.GetSearchHistory(ctx, state.opts.InstanceID, hash)
	if err != nil {
		return time.Time{}, false, err
	}
	for _, dup := range dups {
		last, ok, err := s.automationStore.GetSearchHistory(ctx, state.opts.InstanceID, dup)
		if err != nil {
			return time.Time{}, false, err
		}
		if ok && last.After(newest) {
			newest, found = last, true
		}
	}
	return newest, found, nil
}
