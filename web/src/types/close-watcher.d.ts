/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

declare class CloseWatcher {
  onclose: (() => void) | null
  destroy(): void
}
