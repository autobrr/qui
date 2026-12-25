-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

-- outage_alerts holds the outages of a Library Scan that qui already sent an
-- alert for, so that a restart does not send it again. It is a JSON object with
-- one entry for each affected instance.
ALTER TABLE cross_seed_search_settings ADD COLUMN outage_alerts TEXT NOT NULL DEFAULT '{}';
