// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models

import (
	"context"
	"fmt"
)

type LibraryScanQueue string

const (
	LibraryScanFirstSearches LibraryScanQueue = "first_searches"
	LibraryScanRepeats       LibraryScanQueue = "repeats"
)

func (s *CrossSeedStore) LibraryScanTurns(ctx context.Context) (map[LibraryScanQueue]int, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT queue, instance_id FROM cross_seed_library_scan_turns`)
	if err != nil {
		return nil, fmt.Errorf("query library scan turns: %w", err)
	}
	defer rows.Close()

	turns := make(map[LibraryScanQueue]int, 2)
	for rows.Next() {
		var queue LibraryScanQueue
		var instanceID int
		if err := rows.Scan(&queue, &instanceID); err != nil {
			return nil, fmt.Errorf("scan library scan turn: %w", err)
		}
		turns[queue] = instanceID
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate library scan turns: %w", err)
	}
	return turns, nil
}

func (s *CrossSeedStore) SaveLibraryScanTurn(ctx context.Context, queue LibraryScanQueue, instanceID int) error {
	const query = `
		INSERT INTO cross_seed_library_scan_turns (queue, instance_id) VALUES (?, ?)
		ON CONFLICT(queue) DO UPDATE SET instance_id = excluded.instance_id
	`
	if _, err := s.db.ExecContext(ctx, query, queue, instanceID); err != nil {
		return fmt.Errorf("save library scan turn: %w", err)
	}
	return nil
}

func (s *CrossSeedStore) CreateScheduledSearchRun(ctx context.Context, run *CrossSeedSearchRun) (*CrossSeedSearchRun, error) {
	var created *CrossSeedSearchRun
	err := s.inSearchRunTx(ctx, func(tx searchRunDB) error {
		id, err := insertSearchRun(ctx, tx, run)
		if err != nil {
			return err
		}
		if err := saveLastScheduledSearchRun(ctx, tx, run.StartedAt); err != nil {
			return err
		}
		created, err = getSearchRun(ctx, tx, id, true)
		return err
	})
	return created, err
}
