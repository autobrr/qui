-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

ALTER TABLE instance_backup_runs ADD COLUMN lifetime_counters_state TEXT NOT NULL DEFAULT '';
ALTER TABLE instance_backup_runs ADD COLUMN lifetime_counters_bytes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE instance_backup_runs ADD COLUMN lifetime_counters_path TEXT NOT NULL DEFAULT '';

DROP VIEW instance_backup_runs_view;
CREATE VIEW instance_backup_runs_view AS
SELECT
    ibr.id,
    ibr.instance_id,
    sp_kind.value AS kind,
    sp_status.value AS status,
    sp_requested_by.value AS requested_by,
    ibr.requested_at,
    ibr.started_at,
    ibr.completed_at,
    sp_archive.value AS archive_path,
    sp_manifest.value AS manifest_path,
    ibr.total_bytes,
    ibr.torrent_count,
    ibr.category_counts_json,
    ibr.categories_json,
    ibr.tags_json,
    sp_error.value AS error_message,
    ibr.lifetime_counters_state,
    ibr.lifetime_counters_bytes,
    ibr.lifetime_counters_path
FROM instance_backup_runs ibr
JOIN string_pool sp_kind ON ibr.kind_id = sp_kind.id
JOIN string_pool sp_status ON ibr.status_id = sp_status.id
JOIN string_pool sp_requested_by ON ibr.requested_by_id = sp_requested_by.id
LEFT JOIN string_pool sp_error ON ibr.error_message_id = sp_error.id
LEFT JOIN string_pool sp_archive ON ibr.archive_path_id = sp_archive.id
LEFT JOIN string_pool sp_manifest ON ibr.manifest_path_id = sp_manifest.id;
