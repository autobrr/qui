-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

CREATE TABLE IF NOT EXISTS whats_new_prompt (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    last_version TEXT NOT NULL,
    prompt_version TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
