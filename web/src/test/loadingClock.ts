/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { vi } from "vitest"

let latest = 1_000_000_000

export function loadingClock() {
  latest += 1_000_000
  const startedAt = latest
  const now = vi.spyOn(performance, "now").mockReturnValue(startedAt)
  return {
    startedAt,
    after: (ms: number) => {
      now.mockReturnValue(startedAt + ms)
    },
  }
}
