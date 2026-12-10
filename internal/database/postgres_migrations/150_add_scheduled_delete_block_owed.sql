-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

ALTER TABLE scheduled_deletes ADD COLUMN block_owed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE scheduled_deletes ADD COLUMN owed_torrent_name TEXT NOT NULL DEFAULT '';
ALTER TABLE scheduled_deletes ADD COLUMN owed_tracker TEXT NOT NULL DEFAULT '';
