/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { _resetClientSettingsForTests, markClientSettingsUnavailable } from "@/lib/client-settings"
import type { LogSettings } from "@/types"
import type { LogFile } from "@/types/logs"

const mocks = vi.hoisted(() => ({
  settings: undefined as LogSettings | undefined,
  updateLogSettings: vi.fn(),
  updateLogExclusions: vi.fn(),
  files: [] as LogFile[],
  downloadLogFile: vi.fn(),
  translation: { t: (key: string) => key, i18n: { resolvedLanguage: "en", language: "en" } },
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => mocks.translation,
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/lib/api", () => ({
  api: {
    getLogSettings: () => Promise.resolve(mocks.settings),
    updateLogSettings: mocks.updateLogSettings,
    getLogStreamUrl: () => "/api/logs/stream",
    getLogFiles: () => Promise.resolve(mocks.files),
    downloadLogFile: mocks.downloadLogFile,
    getLogExclusions: () => Promise.resolve({ patterns: [] }),
    updateLogExclusions: mocks.updateLogExclusions,
  },
}))

import { LogSettingsPanel } from "./LogSettingsPanel"

class FakeEventSource {
  static instances: FakeEventSource[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  constructor() {
    FakeEventSource.instances.push(this)
  }
  close() {}
}

beforeEach(() => {
  _resetClientSettingsForTests()
  FakeEventSource.instances = []
  vi.stubGlobal("EventSource", FakeEventSource)
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: vi.fn() })
  mocks.settings = { level: "INFO", path: "/config/logs/qui.log", maxSize: 50, maxBackups: 3 }
  mocks.updateLogSettings.mockReset().mockImplementation((update: Partial<LogSettings>) => Promise.resolve({ ...mocks.settings, ...update }))
  mocks.updateLogExclusions.mockReset().mockImplementation((update: { patterns: string[] }) => Promise.resolve(update))
  mocks.files = []
  mocks.downloadLogFile.mockReset()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><TooltipProvider><LogSettingsPanel /></TooltipProvider></QueryClientProvider>)
}

const save = () => fireEvent.click(screen.getByRole("button", { name: "logs.configuration.saveSettings" }))

describe("LogSettingsPanel", () => {
  it("saves a level change while the environment locks the max size at 0", async () => {
    mocks.settings = { ...mocks.settings!, maxSize: 0, locked: { maxSize: "environment" } }
    renderPanel()

    const combobox = await screen.findByRole("combobox")
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "logs.configuration.saveSettings" }).disabled).toBe(true)
    fireEvent.keyDown(combobox, { key: "ArrowDown" })
    fireEvent.click(screen.getByRole("option", { name: "DEBUG" }))
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "logs.configuration.saveSettings" }).disabled).toBe(false)
    save()

    await waitFor(() => expect(mocks.updateLogSettings).toHaveBeenCalledWith({ level: "DEBUG" }))
    expect(screen.queryByText("logs.validation.maxSize")).toBeNull()
  })

  it("reads a max size in exponent form as the whole number", async () => {
    renderPanel()

    fireEvent.change(await screen.findByLabelText("logs.configuration.maxSize"), { target: { value: "1e3" } })
    save()

    await waitFor(() => expect(mocks.updateLogSettings).toHaveBeenCalledWith({ maxSize: 1000 }))
  })

  it("mutes an entry, and does not open it, on Enter on its level badge", async () => {
    const user = userEvent.setup()
    renderPanel()
    act(() => FakeEventSource.instances[0].onmessage?.({ data: JSON.stringify({ level: "info", time: "2026-01-02T03:04:05Z", message: "tick", n: 1 }) }))

    screen.getByRole("button", { name: "info" }).focus()
    await user.keyboard("{Enter}")

    await waitFor(() => expect(mocks.updateLogExclusions).toHaveBeenCalledWith({ patterns: ["tick"] }))
    expect(screen.queryByText("logs.entryDialog.title")).toBeNull()
  })

  it("takes no level pick until the saved client settings load", async () => {
    renderPanel()
    fireEvent.click(screen.getByRole("button", { name: /logs\.viewer\.allLevels/ }))

    const checkboxes = await screen.findAllByRole("checkbox")
    expect(checkboxes.every((checkbox) => checkbox.hasAttribute("disabled"))).toBe(true)
    expect(screen.getByRole("button", { name: "logs.viewer.none" }).hasAttribute("disabled")).toBe(true)

    act(() => markClientSettingsUnavailable())
    expect(screen.getAllByRole("checkbox").some((checkbox) => checkbox.hasAttribute("disabled"))).toBe(false)
    expect(screen.getByRole("button", { name: "logs.viewer.none" }).hasAttribute("disabled")).toBe(false)
  })

  it("shows the percent of a running download on the row of that file", async () => {
    mocks.files = [
      { name: "qui.log", sizeBytes: 120, modTime: "2026-12-01T10:00:00Z" },
      { name: "qui-old.log", sizeBytes: 100, modTime: "2026-11-30T10:00:00Z" },
    ]
    let finish = () => {}
    mocks.downloadLogFile.mockImplementation((_filename: string, onProgress: (received: number, total: number) => void) => {
      onProgress(42, 100)
      return new Promise<void>((resolve) => {
        finish = resolve
      })
    })
    renderPanel()

    const row = (await screen.findByText("qui.log")).closest("li")
    if (!row) throw new Error("no row for qui.log")
    fireEvent.click(within(row).getAllByRole("button", { name: "logs.files.download" })[0])

    expect(await within(row).findByText("logs.files.downloadProgress")).toBeTruthy()
    expect(mocks.downloadLogFile).toHaveBeenCalledWith("qui.log", expect.any(Function), 120)
    const other = screen.getByText("qui-old.log").closest("li")
    if (!other) throw new Error("no row for qui-old.log")
    expect(within(other).queryByText("logs.files.downloadProgress")).toBeNull()

    await act(async () => finish())
    await waitFor(() => expect(within(row).queryByText("logs.files.downloadProgress")).toBeNull())
  })

  it("parses each SSE log line once, batches bursts, virtualizes large lists, and filters pre-parsed fields", async () => {
    const rafCallbacks: FrameRequestCallback[] = []
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb)
      return rafCallbacks.length
    })
    vi.stubGlobal("cancelAnimationFrame", vi.fn())

    const { container } = renderPanel()
    const es = FakeEventSource.instances[0]
    const parseSpy = vi.spyOn(JSON, "parse")

    act(() => {
      for (let i = 0; i < 200; i++) {
        es.onmessage?.({
          data: JSON.stringify({
            level: "info",
            time: "2026-01-02T03:04:05Z",
            message: `entry-${i}`,
            tag: i === 199 ? "needle-extra" : "noise",
          }),
        })
      }
    })

    expect(parseSpy).toHaveBeenCalledTimes(200)
    const region = container.querySelector("[role=\"region\"]")
    expect(region).not.toBeNull()
    expect(region?.querySelectorAll("[role=\"button\"]").length).toBe(1)

    act(() => {
      while (rafCallbacks.length > 0) {
        rafCallbacks.shift()?.(16)
      }
    })

    expect(parseSpy).toHaveBeenCalledTimes(200)
    const mountedRows = region?.querySelectorAll("[role=\"button\"]").length ?? 0
    expect(mountedRows).toBeGreaterThan(1)
    expect(mountedRows).toBeLessThan(100)

    fireEvent.change(screen.getByRole("textbox", { name: "logs.viewer.searchPlaceholder" }), {
      target: { value: "needle-extra" },
    })

    expect(await screen.findByText("entry-199")).toBeTruthy()
    expect(parseSpy).toHaveBeenCalledTimes(200)
  })

  it("keeps showing new lines while a background tab pauses animation frames", async () => {
    vi.stubGlobal("requestAnimationFrame", () => 1)
    vi.stubGlobal("cancelAnimationFrame", vi.fn())
    renderPanel()
    const es = FakeEventSource.instances[0]

    act(() => {
      for (let i = 0; i < 1500; i++) {
        es.onmessage?.({ data: JSON.stringify({ level: "info", message: `entry-${i}` }) })
      }
    })
    fireEvent.change(screen.getByRole("textbox", { name: "logs.viewer.searchPlaceholder" }), {
      target: { value: "entry-999" },
    })

    expect(await screen.findByText("entry-999")).toBeTruthy()
  })

  it("keeps the lines that wait for an animation frame when the stream reconnects", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    vi.stubGlobal("requestAnimationFrame", () => 1)
    vi.stubGlobal("cancelAnimationFrame", vi.fn())
    try {
      renderPanel()
      const es = FakeEventSource.instances[0]
      act(() => {
        for (let i = 0; i < 10; i++) {
          es.onmessage?.({ data: JSON.stringify({ level: "info", message: `entry-${i}` }) })
        }
        es.onerror?.()
      })
      act(() => { vi.advanceTimersByTime(3000) })
      expect(FakeEventSource.instances).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
    fireEvent.change(screen.getByRole("textbox", { name: "logs.viewer.searchPlaceholder" }), {
      target: { value: "entry-9" },
    })

    expect(await screen.findByText("entry-9")).toBeTruthy()
  })
})
