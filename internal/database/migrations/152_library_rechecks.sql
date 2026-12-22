-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

ALTER TABLE run_results ADD COLUMN recheck TEXT NOT NULL DEFAULT '';
ALTER TABLE run_results ADD COLUMN missing_bytes INTEGER NOT NULL DEFAULT 0;

CREATE INDEX idx_library_rechecks ON run_results (run_kind, run_id, recheck)
    WHERE recheck <> '';
