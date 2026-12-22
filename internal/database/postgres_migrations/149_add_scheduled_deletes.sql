-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

CREATE TABLE IF NOT EXISTS scheduled_deletes (
    instance_id          INTEGER NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
    torrent_hash         TEXT NOT NULL,
    added_on             BIGINT NOT NULL,
    seeding_time_seconds BIGINT,
    ratio                DOUBLE PRECISION,
    delete_files         BOOLEAN NOT NULL DEFAULT FALSE,
    block_cross_seeds    BOOLEAN NOT NULL DEFAULT FALSE,
    created_at           TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (instance_id, torrent_hash),
    CHECK (seeding_time_seconds IS NOT NULL OR ratio IS NOT NULL),
    CHECK (seeding_time_seconds IS NULL OR seeding_time_seconds > 0),
    CHECK (ratio IS NULL OR ratio > 0)
);
