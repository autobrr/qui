-- Copyright (c) 2025-2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

ALTER TABLE automations ALTER COLUMN instance_id DROP NOT NULL;

ALTER TABLE automation_pending_deletes DROP CONSTRAINT automation_pending_deletes_pkey;
ALTER TABLE automation_pending_deletes ADD PRIMARY KEY (rule_id, instance_id, torrent_hash);
