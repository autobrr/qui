/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { CatchBoundary } from "@tanstack/react-router"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  translation: { t: (key: string) => key },
  reportsAvailable: false,
  reportError: vi.fn(),
  clearServiceWorker: vi.fn<() => Promise<void>>(),
}))

vi.mock("@/lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api")>(),
  clearQuiServiceWorker: mocks.clearServiceWorker,
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => mocks.translation,
}))

vi.mock("@/hooks/useProblemReportsAvailable", () => ({
  useProblemReportsAvailable: () => mocks.reportsAvailable,
}))

vi.mock("@/hooks/useIsAuthed", () => ({ useIsAuthed: () => true }))
vi.mock("sonner", () => ({ toast: { error: mocks.reportError } }))

vi.mock("@/components/problem-reports/ProblemReportDialog", () => {
  throw new Error("Missing dialog chunk")
})

import { ProblemReportHost } from "@/components/problem-reports/LazyProblemReportDialogRoot"
import { closeProblemReport, readProblemReportOpenState } from "@/components/problem-reports/open"
import { RouteError } from "./RouteError"

describe("RouteError", () => {
  it("keeps the original error and Reload usable if the report dialog cannot load", async () => {
    mocks.reportsAvailable = true
    const reload = vi.fn()
    vi.stubGlobal("location", { ...window.location, reload })
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      render(
        <CatchBoundary getResetKey={() => 0}>
          <ProblemReportHost>
            <RouteError error={new Error("Navigation failed")} reset={() => {}} />
          </ProblemReportHost>
        </CatchBoundary>
      )
      fireEvent.click(screen.getByRole("button", { name: "routeError.report" }))
      await waitFor(() => expect(mocks.reportError).toHaveBeenCalledWith("problemReports.errors.openFailed"))
      expect(readProblemReportOpenState().open).toBe(false)
      expect(screen.getByRole("alert").textContent).toBe("Navigation failed")
      fireEvent.click(screen.getByRole("button", { name: "routeError.reload" }))
      expect(reload).toHaveBeenCalledOnce()
    } finally {
      act(() => closeProblemReport())
      logged.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it.each([
    [true, 1],
    [false, 0],
  ])("with problem reports available %s, offers %i report buttons", (available, buttons) => {
    mocks.reportsAvailable = available

    render(<RouteError error={new Error("boom")} reset={() => {}} />)

    expect(screen.getByRole("alert").textContent).toBe("boom")
    expect(screen.queryAllByRole("button", { name: "routeError.report" })).toHaveLength(buttons)
  })
})

describe("RouteError while the app reloads for a new build", () => {
  const reload = vi.fn()
  const listeners: Array<[string, EventListenerOrEventListenerObject]> = []
  const addEventListener = window.addEventListener.bind(window)

  async function renderAfterMissingFile() {
    vi.resetModules()
    const { setupPWAAutoUpdate } = await import("@/pwa")
    const { RouteError: FreshRouteError } = await import("./RouteError")
    setupPWAAutoUpdate()
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }))
    render(<FreshRouteError error={new Error("boom")} reset={() => {}} />)
  }

  beforeEach(() => {
    vi.useFakeTimers()
    sessionStorage.clear()
    reload.mockReset()
    vi.stubGlobal("location", { ...window.location, reload })
    vi.spyOn(window, "addEventListener").mockImplementation((type, listener, options) => {
      listeners.push([type, listener])
      addEventListener(type, listener, options)
    })
  })

  afterEach(() => {
    for (const [type, listener] of listeners.splice(0)) window.removeEventListener(type, listener)
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("shows the error only when the reload does not come", async () => {
    mocks.clearServiceWorker.mockReturnValue(new Promise(() => {}))

    await renderAfterMissingFile()

    expect(screen.queryByRole("alert")).toBeNull()

    act(() => {
      vi.runAllTimers()
    })

    expect(screen.getByRole("alert").textContent).toBe("boom")
    expect(reload).not.toHaveBeenCalled()
  })

  it("keeps the error away once the reload is under way", async () => {
    mocks.clearServiceWorker.mockResolvedValue(undefined)

    await renderAfterMissingFile()
    await act(async () => {
      await vi.runAllTimersAsync()
    })

    expect(reload).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole("alert")).toBeNull()
  })
})
