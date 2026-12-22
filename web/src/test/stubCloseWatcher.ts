/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act } from "@testing-library/react"
import { vi } from "vitest"

export function stubCloseWatcher() {
  const active = new Set<FakeCloseWatcher>()

  class FakeCloseWatcher {
    onclose: (() => void) | null = null

    constructor() {
      active.add(this)
    }

    destroy() {
      active.delete(this)
    }
  }

  vi.stubGlobal("CloseWatcher", FakeCloseWatcher)
  return function back() {
    const watcher = Array.from(active).at(-1)
    if (!watcher) return "navigate"
    watcher.destroy()
    act(() => watcher.onclose?.())
    return "handled"
  }
}
