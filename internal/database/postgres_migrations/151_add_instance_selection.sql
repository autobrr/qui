-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

ALTER TABLE instances ADD COLUMN selection_key TEXT;
UPDATE instances SET selection_key = replace(gen_random_uuid()::text, '-', '');
CREATE UNIQUE INDEX idx_instances_selection_key ON instances(selection_key);

ALTER TABLE automations ADD COLUMN instance_selection TEXT;
