-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

ALTER TABLE cross_seed_search_runs ADD COLUMN results_kept BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE cross_seed_search_runs ADD COLUMN results_failed INTEGER NOT NULL DEFAULT 0;
UPDATE cross_seed_search_runs SET results_failed = torrents_failed;
ALTER TABLE cross_seed_search_runs DROP COLUMN results_json;
