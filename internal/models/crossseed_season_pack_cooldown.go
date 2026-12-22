// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

type SeasonPackCooldownScope string

const (
	SeasonPackCooldownRelease     SeasonPackCooldownScope = "release"
	SeasonPackCooldownTorrent     SeasonPackCooldownScope = "torrent"
	SeasonPackCooldownSkipRecheck SeasonPackCooldownScope = "skip_recheck"
)

type SeasonPackCooldown struct {
	Scope          SeasonPackCooldownScope
	Key            string
	UsableEpisodes int
	HeldForGood    bool
	FailedAt       time.Time
}

func (s *CrossSeedStore) RecordSeasonPackCooldown(ctx context.Context, cooldown SeasonPackCooldown, expiredBefore time.Time) error {
	if _, err := s.db.ExecContext(ctx, `
		DELETE FROM cross_seed_season_pack_cooldowns
		WHERE held_for_good = ? AND failed_at < ?
	`, false, expiredBefore); err != nil {
		return fmt.Errorf("delete expired season pack cooldowns: %w", err)
	}
	if _, err := s.db.ExecContext(ctx, `
		INSERT INTO cross_seed_season_pack_cooldowns (scope, pack_key, usable_episodes, held_for_good, failed_at)
		VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(scope, pack_key) DO UPDATE SET
			usable_episodes = CASE
				WHEN cross_seed_season_pack_cooldowns.usable_episodes > excluded.usable_episodes
				THEN cross_seed_season_pack_cooldowns.usable_episodes
				ELSE excluded.usable_episodes
			END,
			held_for_good = cross_seed_season_pack_cooldowns.held_for_good OR excluded.held_for_good,
			failed_at = excluded.failed_at
	`, string(cooldown.Scope), cooldown.Key, cooldown.UsableEpisodes, cooldown.HeldForGood, cooldown.FailedAt); err != nil {
		return fmt.Errorf("record season pack cooldown: %w", err)
	}
	return nil
}

func (s *CrossSeedStore) DeleteSeasonPackCooldowns(ctx context.Context, scope SeasonPackCooldownScope, keys []string) error {
	if len(keys) == 0 {
		return nil
	}
	args := make([]any, 0, 1+len(keys))
	args = append(args, string(scope))
	for _, key := range keys {
		args = append(args, key)
	}
	if _, err := s.db.ExecContext(ctx, `
		DELETE FROM cross_seed_season_pack_cooldowns
		WHERE scope = ? AND pack_key IN (`+buildPlaceholders(len(keys))+`)
	`, args...); err != nil {
		return fmt.Errorf("delete season pack cooldowns: %w", err)
	}
	return nil
}

func (s *CrossSeedStore) GetSeasonPackCooldown(ctx context.Context, scope SeasonPackCooldownScope, key string) (SeasonPackCooldown, bool, error) {
	cooldown := SeasonPackCooldown{Scope: scope, Key: key}
	err := s.db.QueryRowContext(ctx, `
		SELECT usable_episodes, held_for_good, failed_at
		FROM cross_seed_season_pack_cooldowns
		WHERE scope = ? AND pack_key = ?
	`, string(scope), key).Scan(&cooldown.UsableEpisodes, &cooldown.HeldForGood, &cooldown.FailedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return SeasonPackCooldown{}, false, nil
	}
	if err != nil {
		return SeasonPackCooldown{}, false, fmt.Errorf("get season pack cooldown: %w", err)
	}
	return cooldown, true, nil
}
