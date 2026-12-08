-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

CREATE TABLE IF NOT EXISTS transfer_defaults (
    id                    INTEGER PRIMARY KEY CHECK (id = 1),
    target_instance_id    INTEGER REFERENCES instances(id) ON DELETE SET NULL,
    save_path             TEXT NOT NULL DEFAULT '',
    save_path_from_source BOOLEAN NOT NULL DEFAULT FALSE,
    category              TEXT NOT NULL DEFAULT '',
    category_from_source  BOOLEAN NOT NULL DEFAULT TRUE,
    tags                  TEXT NOT NULL DEFAULT '[]',
    tags_from_source      BOOLEAN NOT NULL DEFAULT TRUE,
    after_transfer        TEXT NOT NULL DEFAULT 'removeWithFiles',
    leave_stopped         BOOLEAN NOT NULL DEFAULT FALSE,
    way                   TEXT NOT NULL DEFAULT 'auto',
    leave_cross_seeds     BOOLEAN NOT NULL DEFAULT FALSE
);
