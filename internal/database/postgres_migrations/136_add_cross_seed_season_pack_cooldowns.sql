-- Copyright (c) 2025-2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

CREATE TABLE IF NOT EXISTS cross_seed_season_pack_cooldowns (
    scope           TEXT NOT NULL,
    pack_key        TEXT NOT NULL,
    usable_episodes INTEGER NOT NULL DEFAULT 0,
    held_for_good   BOOLEAN NOT NULL DEFAULT FALSE,
    failed_at       TIMESTAMP NOT NULL,
    PRIMARY KEY (scope, pack_key)
);

CREATE INDEX IF NOT EXISTS idx_cross_seed_season_pack_cooldowns_failed_at ON cross_seed_season_pack_cooldowns(failed_at);

DELETE FROM cross_seed_search_history WHERE torrent_hash LIKE 'packfail:%';
