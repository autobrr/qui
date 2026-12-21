-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

ALTER TABLE orphan_scan_files ADD COLUMN link_base_dir_only INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orphan_scan_runs ADD COLUMN link_base_dirs TEXT NOT NULL DEFAULT '';
ALTER TABLE orphan_scan_runs ADD COLUMN link_base_dir_note TEXT NOT NULL DEFAULT '';
ALTER TABLE orphan_scan_runs ADD COLUMN link_base_dir_files INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orphan_scan_runs ADD COLUMN files_kept INTEGER NOT NULL DEFAULT 0;
