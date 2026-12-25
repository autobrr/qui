-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

-- instance_ids holds the instances that a Library Scan searches. instance_id
-- keeps the instance of a selection of one, and is NULL for any other selection.
ALTER TABLE cross_seed_search_settings ADD COLUMN instance_ids TEXT NOT NULL DEFAULT '[]';

UPDATE cross_seed_search_settings
SET instance_ids = '[' || CAST(instance_id AS TEXT) || ']'
WHERE instance_id IS NOT NULL;
