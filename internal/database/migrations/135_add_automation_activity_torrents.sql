-- Copyright (c) 2025-2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

CREATE TABLE IF NOT EXISTS automation_activity_torrents (
    activity_id        INTEGER NOT NULL REFERENCES automation_activity(id) ON DELETE CASCADE,
    item_index         INTEGER NOT NULL,
    hash               TEXT NOT NULL,
    name               TEXT NOT NULL,
    tracker_domain     TEXT NOT NULL DEFAULT '',
    tags_added         TEXT,
    tags_removed       TEXT,
    category           TEXT NOT NULL DEFAULT '',
    move_path          TEXT NOT NULL DEFAULT '',
    size               INTEGER,
    ratio              REAL,
    added_on           INTEGER,
    upload_limit_kib   INTEGER,
    download_limit_kib INTEGER,
    ratio_limit        REAL,
    seeding_minutes    INTEGER,
    PRIMARY KEY (activity_id, item_index)
);
