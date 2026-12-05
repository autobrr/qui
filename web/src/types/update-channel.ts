/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export type UpdateChannel = "stable" | "nightly"

export interface UpdateChannelSettings {
  channel: UpdateChannel
  buildChannel: UpdateChannel
}
