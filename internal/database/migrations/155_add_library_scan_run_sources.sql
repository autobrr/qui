-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

-- A Library Scan run over several instances has no instance_id. Each of its
-- instances has a row in cross_seed_search_run_sources.
CREATE TABLE cross_seed_search_runs_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    instance_id INTEGER,
    status TEXT NOT NULL,
    started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at DATETIME,
    total_torrents INTEGER NOT NULL DEFAULT 0,
    processed INTEGER NOT NULL DEFAULT 0,
    torrents_with_cross_seeds INTEGER NOT NULL DEFAULT 0,
    torrents_failed INTEGER NOT NULL DEFAULT 0,
    torrents_skipped INTEGER NOT NULL DEFAULT 0,
    message TEXT,
    error_message TEXT,
    filters_json TEXT,
    indexer_ids_json TEXT,
    interval_seconds INTEGER NOT NULL DEFAULT 60,
    cooldown_minutes INTEGER NOT NULL DEFAULT 360,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    cross_seeds_added INTEGER NOT NULL DEFAULT 0,
    gazelle_summary_json TEXT,
    kind TEXT NOT NULL DEFAULT 'manual',
    search_limit INTEGER NOT NULL DEFAULT 0,
    waiting_torrents INTEGER NOT NULL DEFAULT 0,
    results_kept BOOLEAN NOT NULL DEFAULT 0,
    results_failed INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE CASCADE
);

INSERT INTO cross_seed_search_runs_new (
    id, instance_id, status, started_at, completed_at, total_torrents, processed, torrents_with_cross_seeds, torrents_failed, torrents_skipped,
    message, error_message, filters_json, indexer_ids_json, interval_seconds, cooldown_minutes, created_at, cross_seeds_added,
    gazelle_summary_json, kind, search_limit, waiting_torrents, results_kept, results_failed
)
SELECT
    id, instance_id, status, started_at, completed_at, total_torrents, processed, torrents_with_cross_seeds, torrents_failed, torrents_skipped,
    message, error_message, filters_json, indexer_ids_json, interval_seconds, cooldown_minutes, created_at, cross_seeds_added,
    gazelle_summary_json, kind, search_limit, waiting_torrents, results_kept, results_failed
FROM cross_seed_search_runs;

DELETE FROM sqlite_sequence WHERE name = 'cross_seed_search_runs_new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'cross_seed_search_runs_new', seq FROM sqlite_sequence WHERE name = 'cross_seed_search_runs';

DROP TABLE cross_seed_search_runs;
ALTER TABLE cross_seed_search_runs_new RENAME TO cross_seed_search_runs;

CREATE INDEX idx_cross_seed_search_runs_instance ON cross_seed_search_runs(instance_id, started_at DESC);

-- instance_id has no foreign key: the name and the totals of an instance stay
-- in the run after the instance is deleted.
CREATE TABLE cross_seed_search_run_sources (
    run_id INTEGER NOT NULL REFERENCES cross_seed_search_runs(id) ON DELETE CASCADE,
    instance_id INTEGER NOT NULL,
    instance_name TEXT NOT NULL,
    state TEXT NOT NULL,
    total_torrents INTEGER NOT NULL DEFAULT 0,
    processed INTEGER NOT NULL DEFAULT 0,
    torrents_with_cross_seeds INTEGER NOT NULL DEFAULT 0,
    cross_seeds_added INTEGER NOT NULL DEFAULT 0,
    torrents_failed INTEGER NOT NULL DEFAULT 0,
    torrents_skipped INTEGER NOT NULL DEFAULT 0,
    waiting_torrents INTEGER NOT NULL DEFAULT 0,
    results_failed INTEGER NOT NULL DEFAULT 0,
    gazelle_summary_json TEXT,
    crossseed_instance_id INTEGER,
    crossseed_instance_name TEXT NOT NULL DEFAULT '',
    unavailable_instance_id INTEGER,
    unavailable_instance_name TEXT NOT NULL DEFAULT '',
    unavailable_cause TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (run_id, instance_id)
);

CREATE INDEX idx_cross_seed_search_run_sources_instance ON cross_seed_search_run_sources(instance_id, run_id);

-- source_instance_id is 0 for a run that has no source rows.
CREATE TABLE run_result_counts_new (
    run_kind TEXT NOT NULL,
    run_id INTEGER NOT NULL,
    source_instance_id INTEGER NOT NULL DEFAULT 0,
    reason TEXT NOT NULL,
    result_class TEXT NOT NULL,
    result_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (run_kind, run_id, source_instance_id, reason)
);

INSERT INTO run_result_counts_new (run_kind, run_id, reason, result_class, result_count)
SELECT run_kind, run_id, reason, result_class, result_count FROM run_result_counts;

DROP TABLE run_result_counts;
ALTER TABLE run_result_counts_new RENAME TO run_result_counts;
