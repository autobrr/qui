// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"
)

type LibraryScanOutageAlert struct {
	UnavailableInstanceID int  `json:"unavailableInstanceId"`
	ScheduleBlocked       bool `json:"scheduleBlocked,omitzero"`
}

func (s *CrossSeedStore) LibraryScanOutageAlerts(ctx context.Context) (map[int]LibraryScanOutageAlert, error) {
	var stored string
	err := s.db.QueryRowContext(ctx, `SELECT outage_alerts FROM cross_seed_search_settings WHERE id = 1`).Scan(&stored)
	if errors.Is(err, sql.ErrNoRows) {
		return map[int]LibraryScanOutageAlert{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("query library scan outage alerts: %w", err)
	}
	alerts := map[int]LibraryScanOutageAlert{}
	if err := json.Unmarshal([]byte(stored), &alerts); err != nil {
		return nil, fmt.Errorf("decode library scan outage alerts: %w", err)
	}
	return alerts, nil
}

func (s *CrossSeedStore) SaveLibraryScanOutageAlerts(ctx context.Context, alerts map[int]LibraryScanOutageAlert) error {
	encoded, err := json.Marshal(alerts, json.Deterministic(true))
	if err != nil {
		return fmt.Errorf("encode library scan outage alerts: %w", err)
	}
	const query = `
		INSERT INTO cross_seed_search_settings (id, outage_alerts) VALUES (1, ?)
		ON CONFLICT(id) DO UPDATE SET outage_alerts = excluded.outage_alerts
	`
	if _, err := s.db.ExecContext(ctx, query, string(encoded)); err != nil {
		return fmt.Errorf("save library scan outage alerts: %w", err)
	}
	return nil
}
