/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { _resetFeatureNoticesForTests } from "@/components/feature-notice/due-notice"
import { _resetProblemReportDraftForTests } from "@/components/problem-reports/draft"
import { clearRecentReportErrors, closeProblemReport, openProblemReport, readProblemReportOpenState } from "@/components/problem-reports/open"
import { useBrowserErrors } from "@/hooks/useBrowserErrors"
import { recentBrowserErrors } from "@/lib/browser-errors"
import { _resetClientSettingsForTests, applyServerSettings, seedAndMarkReady } from "@/lib/client-settings"

function loadClientSettings(settings: Record<string, string>) {
  act(() => {
    applyServerSettings(settings)
    seedAndMarkReady(settings)
  })
}

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  _resetFeatureNoticesForTests()
  _resetProblemReportDraftForTests()
})

afterEach(() => {
  act(() => closeProblemReport())
})

describe("useBrowserErrors", () => {
  it("only keeps errors while reporting is available, settings have loaded and incognito mode is off", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const capture = renderHook((available: boolean) => useBrowserErrors(available, clearRecentReportErrors), { initialProps: true })
    try {
      console.warn("Before settings")
      loadClientSettings({ "qui-incognito-mode": "true" })
      console.warn("In incognito mode")
      loadClientSettings({ "qui-incognito-mode": "false" })
      console.warn("Visible")
      expect(recentBrowserErrors()).toMatchObject([{ message: "Visible" }])

      loadClientSettings({ "qui-incognito-mode": "true" })
      expect(recentBrowserErrors()).toEqual([])
      loadClientSettings({ "qui-incognito-mode": "false" })
      console.warn("Visible again")
      openProblemReport()
      expect(readProblemReportOpenState().recentErrors).toMatchObject([{ message: "Visible again" }])
      capture.rerender(false)
      console.warn("Reporting disabled")
      capture.rerender(true)
      expect(recentBrowserErrors()).toEqual([])
      expect(readProblemReportOpenState().recentErrors).toBeUndefined()
    } finally {
      capture.unmount()
      warn.mockRestore()
    }
  })
})
