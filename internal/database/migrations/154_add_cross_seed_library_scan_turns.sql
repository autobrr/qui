-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

-- The instance that took the last turn in each queue of a scheduled Library
-- Scan over several instances. The next run starts with the instance after it.
-- instance_id has no foreign key: the position stays valid after the instance
-- is deleted.
CREATE TABLE cross_seed_library_scan_turns (
    queue TEXT PRIMARY KEY NOT NULL,
    instance_id INTEGER NOT NULL
);
