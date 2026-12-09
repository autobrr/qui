-- Copyright (c) 2026, s0up and the autobrr contributors.
-- SPDX-License-Identifier: GPL-2.0-or-later

-- One row for each pair of a hardlinked cross-seed that stayed on the Transfer
-- source and a torrent of that Transfer on the instance that got it (#5163).
-- separate_copy is true when the Transfer made the files of moved_hash on
-- target_instance_id itself. A row holds no path: a later Transfer of the
-- cross-seed reads the file list of the moved torrent.
CREATE TABLE IF NOT EXISTS transfer_left_cross_seeds (
    source_instance_id INTEGER NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
    hash               TEXT NOT NULL,
    target_instance_id INTEGER NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
    moved_hash         TEXT NOT NULL,
    separate_copy      BOOLEAN NOT NULL DEFAULT FALSE,
    created_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (source_instance_id, hash, target_instance_id, moved_hash)
);
