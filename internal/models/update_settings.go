// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models

import (
	"cmp"
	"context"
	"database/sql"
	"errors"

	"github.com/autobrr/qui/internal/dbinterface"
	"github.com/autobrr/qui/pkg/version"
)

type UpdateSettingsStore struct {
	db dbinterface.Querier
}

func NewUpdateSettingsStore(db dbinterface.Querier) *UpdateSettingsStore {
	return &UpdateSettingsStore{db: db}
}

func (s *UpdateSettingsStore) ChannelOnStart(ctx context.Context, running string) (version.Channel, error) {
	build := version.ChannelOf(running)
	channel, err := s.Channel(ctx)
	if err == nil && channel == "" && build == version.ChannelNightly {
		if _, err := s.db.ExecContext(ctx, `
			INSERT INTO update_settings (id, channel) VALUES (1, ?)
			ON CONFLICT (id) DO NOTHING`, string(build)); err != nil {
			return build, err
		}
		channel, err = s.Channel(ctx)
	}
	return cmp.Or(channel, build), err
}

func (s *UpdateSettingsStore) Channel(ctx context.Context) (version.Channel, error) {
	var channel string
	err := s.db.QueryRowContext(ctx, `SELECT channel FROM update_settings WHERE id = 1`).Scan(&channel)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return version.Channel(channel), err
}

func (s *UpdateSettingsStore) SetChannel(ctx context.Context, channel version.Channel) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO update_settings (id, channel)
		VALUES (1, ?)
		ON CONFLICT (id) DO UPDATE SET
			channel = excluded.channel,
			updated_at = CURRENT_TIMESTAMP
	`, string(channel))
	return err
}
