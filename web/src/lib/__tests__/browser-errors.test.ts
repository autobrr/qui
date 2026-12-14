/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, describe, expect, it, vi } from "vitest"

import { browserErrorText, captureBrowserErrors, recentBrowserErrors, recordRouteError } from "@/lib/browser-errors"
import { clearRecentToasts, syncToasts } from "@/lib/toast-center"

afterEach(() => {
  syncToasts([], false, false)
  clearRecentToasts()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("Browser errors in a Problem report", () => {
  it("keeps script locations and React frames without the server, base path, query or fragment", () => {
    const error = new Error("Minified React error #185; visit https://react.dev/errors/185?args[]=private")
    error.stack = [
      error.message,
      "    at update (https://private.invalid/base/assets/page.js?private=1:2:3)",
      "render@https://private.invalid/base/assets/main.js#private:4:5",
      "    at eval (private)",
    ].join("\n")
    recordRouteError(error, { componentStack: "\n    at Table (https://private.invalid/base/assets/table.js:6:7)" })

    const text = browserErrorText(error)
    expect(text).toContain("Minified React error #185; visit https://react.dev/errors/185")
    expect(text).toContain("update page.js:2:3")
    expect(text).toContain("render main.js:4:5")
    expect(text).toContain("Table table.js:6:7")
    expect(text).not.toMatch(/private|base|assets/)
  })

  it("keeps messages and errors, leaves extra data in the console, and restores the original methods", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const logError = vi.spyOn(console, "error").mockImplementation(() => {})
    const stop = captureBrowserErrors()
    try {
      const error = new Error("Unexpected end of input")
      const data = { private: "private details" }
      console.error("Could not parse", error, "private text", data)
      const later = new Error("Storage blocked")
      later.stack = "    at remove (https://example.invalid/client.js:3:7)"
      console.error("Failed to clear legacy state key:", "private key", later)
      console.warn(data, "private key", null, later)
      console.warn("Request failed https://example.invalid/path?secret=private", data)
      console.warn(data)
      expect(logError).toHaveBeenCalledWith("Could not parse", error, "private text", data)
      expect(warn).toHaveBeenCalledWith(data)
      expect(recentBrowserErrors()).toMatchObject([
        { source: "console.warn", message: "Request failed [URL]" },
        { source: "console.warn", message: "Storage blocked\n  at remove client.js:3:7" },
        { source: "console.error", message: "Failed to clear legacy state key:\nStorage blocked\n  at remove client.js:3:7" },
        { source: "console.error", message: expect.stringContaining("Unexpected end of input") },
      ])
      expect(JSON.stringify(recentBrowserErrors())).not.toContain("private")
    } finally {
      stop()
    }
    expect(console.warn).toBe(warn)
    expect(console.error).toBe(logError)
    expect(recentBrowserErrors()).toEqual([])
  })

  it("offers recent failures from the page, rejected promises and notifications without repeating the selected error", () => {
    vi.useFakeTimers()
    vi.spyOn(console, "error").mockImplementation(() => {})
    syncToasts([{ id: 0, type: "error", title: "While reporting was off" }], false, false)
    vi.advanceTimersByTime(1)
    const stop = captureBrowserErrors()
    try {
      const error = new Error("Could not load the dashboard")
      console.error(error)
      recordRouteError(error, { componentStack: "    at Table (https://private.invalid/base/assets/table.js:6:7)" })
      window.dispatchEvent(new ErrorEvent("error", { message: "Script failed", filename: "https://private.invalid/base/app.js", lineno: 8, colno: 42 }))
      window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new Error("Refresh failed") }))
      syncToasts([
        { id: 1, type: "error", title: "Save failed", description: "Storage full" },
        { id: 2, type: "success", title: "Uploaded" },
      ], false, false)

      expect(recentBrowserErrors()).toHaveLength(4)
      expect(recentBrowserErrors()).toContainEqual(expect.objectContaining({ source: "route", message: expect.stringContaining("Table table.js:6:7") }))
      const entries = recentBrowserErrors(browserErrorText(error))
      expect(entries).toHaveLength(3)
      expect(entries).toEqual(expect.arrayContaining([
        expect.objectContaining({ source: "error", message: "Script failed\n  at app.js:8:42" }),
        expect.objectContaining({ source: "unhandledrejection", message: expect.stringContaining("Refresh failed") }),
        expect.objectContaining({ source: "toast", message: "Save failed\nStorage full" }),
      ]))
    } finally {
      stop()
    }
  })

  it("limits repeats, size, age and count even when an error loops", () => {
    vi.useFakeTimers()
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const stop = captureBrowserErrors()
    try {
      for (let i = 0; i < 12; i++) console.warn("Warning " + i)
      console.warn("Warning 11")
      console.warn("x".repeat(10_000))
      const snapshot = recentBrowserErrors()
      expect(snapshot).toHaveLength(10)
      expect(snapshot[0].message).toHaveLength(2048)
      expect(snapshot[1].message).toBe("Warning 11")
      expect(snapshot[9].message).toBe("Warning 3")
      vi.advanceTimersByTime(5 * 60 * 1000 + 1)
      expect(recentBrowserErrors()).toEqual([])
    } finally {
      stop()
    }
  })
})
