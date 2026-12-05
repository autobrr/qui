-- Copyright (c) 2025-2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

ALTER TABLE problem_reports ADD COLUMN sender TEXT;
ALTER TABLE problem_reports ADD COLUMN sender_name TEXT;
