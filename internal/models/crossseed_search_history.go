// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models

import (
	"context"
	"fmt"
	"time"
)

func (s *CrossSeedStore) GetAllSearchHistoryForInstance(ctx context.Context, instanceID int) (map[string]time.Time, error) {
	const query = `
		SELECT torrent_hash, last_searched_at
		FROM cross_seed_search_history
		WHERE instance_id = ?
	`

	rows, err := s.db.QueryContext(ctx, query, instanceID)
	if err != nil {
		return nil, fmt.Errorf("get all search history: %w", err)
	}
	defer rows.Close()

	history := make(map[string]time.Time)
	for rows.Next() {
		var hash string
		var last time.Time
		if err := rows.Scan(&hash, &last); err != nil {
			return nil, fmt.Errorf("scan search history: %w", err)
		}
		history[hash] = last
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate search history: %w", err)
	}
	return history, nil
}

func (s *CrossSeedStore) GetAllIndexerSearchHistoryForInstance(ctx context.Context, instanceID int) (map[string]map[int]time.Time, error) {
	const query = `
		SELECT torrent_hash, indexer_id, last_searched_at
		FROM cross_seed_search_history_indexers
		WHERE instance_id = ?
	`

	rows, err := s.db.QueryContext(ctx, query, instanceID)
	if err != nil {
		return nil, fmt.Errorf("get all indexer search history: %w", err)
	}
	defer rows.Close()

	history := make(map[string]map[int]time.Time)
	for rows.Next() {
		var hash string
		var indexerID int
		var last time.Time
		if err := rows.Scan(&hash, &indexerID, &last); err != nil {
			return nil, fmt.Errorf("scan indexer search history: %w", err)
		}
		byIndexer := history[hash]
		if byIndexer == nil {
			byIndexer = make(map[int]time.Time)
			history[hash] = byIndexer
		}
		byIndexer[indexerID] = last
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate indexer search history: %w", err)
	}
	return history, nil
}
