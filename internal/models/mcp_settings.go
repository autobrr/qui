// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models

import (
	"context"
	"database/sql"
	"errors"

	"github.com/autobrr/qui/internal/dbinterface"
)

type MCPSettings struct {
	Enabled      bool `json:"enabled"`
	AllowDeletes bool `json:"allowDeletes"`
}

type MCPSettingsStore struct {
	db dbinterface.Querier
}

func NewMCPSettingsStore(db dbinterface.Querier) *MCPSettingsStore {
	return &MCPSettingsStore{db: db}
}

func (s *MCPSettingsStore) Get(ctx context.Context) (MCPSettings, error) {
	var settings MCPSettings
	err := s.db.QueryRowContext(ctx, `SELECT enabled, allow_deletes FROM mcp_settings WHERE id = 1`).Scan(&settings.Enabled, &settings.AllowDeletes)
	if errors.Is(err, sql.ErrNoRows) {
		return MCPSettings{}, nil
	}
	return settings, err
}

func (s *MCPSettingsStore) Set(ctx context.Context, settings MCPSettings) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO mcp_settings (id, enabled, allow_deletes)
		VALUES (1, ?, ?)
		ON CONFLICT (id) DO UPDATE SET
			enabled = excluded.enabled,
			allow_deletes = excluded.allow_deletes,
			updated_at = CURRENT_TIMESTAMP
	`, settings.Enabled, settings.AllowDeletes)
	return err
}

func (s *MCPSettingsStore) Update(ctx context.Context, enabled, allowDeletes *bool) (MCPSettings, error) {
	var settings MCPSettings
	err := s.db.QueryRowContext(ctx, `
		INSERT INTO mcp_settings (id, enabled, allow_deletes)
		VALUES (1, COALESCE(?, FALSE), COALESCE(?, FALSE) AND COALESCE(?, FALSE))
		ON CONFLICT (id) DO UPDATE SET
			enabled = COALESCE(?, mcp_settings.enabled),
			allow_deletes = COALESCE(?, mcp_settings.enabled) AND COALESCE(?, mcp_settings.allow_deletes),
			updated_at = CURRENT_TIMESTAMP
		RETURNING enabled, allow_deletes
	`, enabled, enabled, allowDeletes, enabled, enabled, allowDeletes).Scan(&settings.Enabled, &settings.AllowDeletes)
	return settings, err
}
