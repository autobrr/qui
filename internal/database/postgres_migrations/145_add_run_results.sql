-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

CREATE TABLE IF NOT EXISTS run_results (
    run_kind TEXT NOT NULL,
    run_id BIGINT NOT NULL,
    seq INTEGER NOT NULL,
    result_class TEXT NOT NULL,
    reason TEXT NOT NULL,
    release_title TEXT NOT NULL DEFAULT '',
    indexer_name TEXT NOT NULL DEFAULT '',
    torrent_hash TEXT NOT NULL DEFAULT '',
    torrent_name TEXT NOT NULL DEFAULT '',
    instance_id INTEGER,
    instance_name TEXT NOT NULL DEFAULT '',
    crossseed_instance_id INTEGER,
    crossseed_instance_name TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMP NOT NULL,
    PRIMARY KEY (run_kind, run_id, seq)
);

CREATE TABLE IF NOT EXISTS run_result_counts (
    run_kind TEXT NOT NULL,
    run_id BIGINT NOT NULL,
    reason TEXT NOT NULL,
    result_class TEXT NOT NULL,
    result_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (run_kind, run_id, reason)
);

ALTER TABLE cross_seed_runs ADD COLUMN dry_run BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE cross_seed_runs ADD COLUMN results_kept BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE cross_seed_runs DROP COLUMN results_json;
