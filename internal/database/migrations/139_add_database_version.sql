-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

CREATE TABLE IF NOT EXISTS database_version (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    last_opened TEXT NOT NULL,
    last_stable TEXT
);
