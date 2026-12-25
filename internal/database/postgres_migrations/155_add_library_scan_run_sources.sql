-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

-- A Library Scan run over several instances has no instance_id. Each of its
-- instances has a row in cross_seed_search_run_sources.
ALTER TABLE cross_seed_search_runs ALTER COLUMN instance_id DROP NOT NULL;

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
ALTER TABLE run_result_counts ADD COLUMN source_instance_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE run_result_counts DROP CONSTRAINT run_result_counts_pkey;
ALTER TABLE run_result_counts ADD PRIMARY KEY (run_kind, run_id, source_instance_id, reason);
