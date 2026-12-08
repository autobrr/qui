/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { clearRecentToasts, readToastCenter, syncToasts } from "@/lib/toast-center"
import type { ToastT } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

describe("the recent messages", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    syncToasts([], false, false)
    clearRecentToasts()
    vi.useRealTimers()
  })

  it("keep the last 50 results, the newest first", () => {
    const toasts: ToastT[] = Array.from({ length: 51 }, (_, index) => ({ id: index + 1, type: "success", title: `Result ${index + 1}` }))

    for (let shown = 1; shown <= toasts.length; shown++) syncToasts(toasts.slice(0, shown).reverse(), false, false)

    expect(readToastCenter().recent.map(entry => entry.title)).toEqual(toasts.slice(1).reverse().map(toast => toast.title))
  })

  it("put a message that shows again after it left at the top, with the time it showed again", () => {
    const failed: ToastT = { id: "client-settings-sync-failed", type: "warning", title: "Settings not saved" }
    syncToasts([failed], false, false)
    syncToasts([], false, false)
    vi.advanceTimersByTime(60_000)
    syncToasts([{ id: 2, type: "success", title: "Tags saved" }], false, false)
    syncToasts([], false, false)
    vi.advanceTimersByTime(60_000)
    syncToasts([{ ...failed }], false, false)

    expect(readToastCenter().recent.map(entry => [entry.title, entry.at])).toEqual([
      ["Settings not saved", Date.now()],
      ["Tags saved", Date.now() - 60_000],
    ])
  })
})
