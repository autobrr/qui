-- Copyright (c) 2025-2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

CREATE TABLE automations_new (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    instance_id       INTEGER,
    name              TEXT NOT NULL,
    tracker_pattern   TEXT NOT NULL,
    conditions        TEXT NOT NULL,
    enabled           INTEGER NOT NULL DEFAULT 1,
    sort_order        INTEGER NOT NULL DEFAULT 0,
    created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    interval_seconds  INTEGER,
    free_space_source TEXT,
    dry_run           INTEGER NOT NULL DEFAULT 0,
    sorting_config    TEXT,
    notify            INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE CASCADE
);

INSERT INTO automations_new (id, instance_id, name, tracker_pattern, conditions, enabled, sort_order, created_at, updated_at, interval_seconds, free_space_source, dry_run, sorting_config, notify)
SELECT id, instance_id, name, tracker_pattern, conditions, enabled, sort_order, created_at, updated_at, interval_seconds, free_space_source, dry_run, sorting_config, notify
FROM automations;

DELETE FROM sqlite_sequence WHERE name = 'automations_new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'automations_new', seq FROM sqlite_sequence WHERE name = 'automations';

DROP TABLE automations;
ALTER TABLE automations_new RENAME TO automations;

CREATE INDEX idx_automations_instance ON automations(instance_id, sort_order, id);

CREATE TRIGGER trg_automations_updated
AFTER UPDATE ON automations
BEGIN
    UPDATE automations
    SET updated_at = CURRENT_TIMESTAMP
    WHERE id = NEW.id;
END;

CREATE TABLE automation_pending_deletes_new (
    instance_id        INTEGER NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
    rule_id            INTEGER NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
    torrent_hash       TEXT NOT NULL,
    unregistered_since DATETIME NOT NULL,
    PRIMARY KEY (rule_id, instance_id, torrent_hash)
);

INSERT INTO automation_pending_deletes_new (instance_id, rule_id, torrent_hash, unregistered_since)
SELECT instance_id, rule_id, torrent_hash, unregistered_since
FROM automation_pending_deletes;

DROP TABLE automation_pending_deletes;
ALTER TABLE automation_pending_deletes_new RENAME TO automation_pending_deletes;

CREATE INDEX idx_automation_pending_deletes_instance ON automation_pending_deletes(instance_id);
