-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

ALTER TABLE run_results ADD COLUMN recovery_estimate TEXT NOT NULL DEFAULT '';
