/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { TorznabIndexer } from "@/types"

const INDEXER: TorznabIndexer = {
  id: 1,
  name: "Example indexer",
  base_url: "http://localhost:9117",
  indexer_id: "example",
  backend: "jackett",
  enabled: true,
  priority: 0,
  timeout_seconds: 30,
  capabilities: [],
  categories: [],
  last_test_status: "",
  created_at: "",
  updated_at: "",
}

const mocks = vi.hoisted(() => ({
  stored: [] as TorznabIndexer[],
  translation: { t: (key: string) => key, i18n: { language: "en", resolvedLanguage: "en" } },
  syncTorznabCaps: vi.fn(),
  deleteTorznabIndexer: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastWarning: vi.fn(),
  updateResult: (indexer: TorznabIndexer | undefined): Promise<unknown> => Promise.resolve(indexer),
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => mocks.translation,
}))
vi.mock("sonner", () => ({ toast: { error: mocks.toastError, success: mocks.toastSuccess, warning: mocks.toastWarning } }))
vi.mock("@/components/indexers/IndexerActivityPanel", () => ({ IndexerActivityPanel: () => null }))
vi.mock("@/components/indexers/SearchHistoryPanel", () => ({ SearchHistoryPanel: () => null }))
vi.mock("@/lib/api", () => ({
  api: {
    listTorznabIndexers: () => Promise.resolve(mocks.stored),
    updateTorznabIndexer: (id: number, data: Partial<TorznabIndexer>) => {
      mocks.stored = mocks.stored.map((indexer) => indexer.id === id ? { ...indexer, ...data } : indexer)
      return mocks.updateResult(mocks.stored.find((indexer) => indexer.id === id))
    },
    syncTorznabCaps: mocks.syncTorznabCaps,
    deleteTorznabIndexer: mocks.deleteTorznabIndexer,
  },
}))

import { TooltipProvider } from "@/components/ui/tooltip"
import { _resetClientSettingsForTests, applyServerSettings, seedAndMarkReady } from "@/lib/client-settings"
import { IndexersPage } from "./IndexersPage"

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <IndexersPage />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  mocks.updateResult = (indexer) => Promise.resolve(indexer)
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe("IndexersPage", () => {
  it("keeps a newer switch state when a capability sync answers late", async () => {
    mocks.stored = [INDEXER]
    let finishSync: (indexer: TorznabIndexer) => void = () => {}
    mocks.syncTorznabCaps.mockImplementation(() => new Promise((resolve) => { finishSync = resolve }))
    renderPage()

    const toggle = await screen.findByRole("switch", { name: "kit.enabled" })
    fireEvent.click(screen.getByRole("button", { name: "indexers.table.tooltipSyncCaps" }))
    fireEvent.click(toggle)
    await waitFor(() => expect([toggle.getAttribute("aria-checked"), toggle.hasAttribute("disabled")]).toEqual(["false", false]))

    finishSync({ ...INDEXER, enabled: true, capabilities: ["search"] })
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith("indexers.toast.capsSynced"))

    expect(screen.getByRole("switch", { name: "kit.enabled" }).getAttribute("aria-checked")).toBe("false")
    expect(screen.queryByText("indexers.list.capabilities")).not.toBeNull()
  })

  it("shows the warnings of a switch flip that saved", async () => {
    mocks.stored = [INDEXER]
    mocks.updateResult = (indexer) => Promise.resolve({ ...indexer, warnings: ["Failed to fetch capabilities - sync manually later"] })
    renderPage()

    fireEvent.click(await screen.findByRole("switch", { name: "kit.enabled" }))

    await waitFor(() => expect(mocks.toastWarning).toHaveBeenCalledWith("indexers.dialog.toast.updatedWithWarnings"))
  })

  it("flips the switch back with an error when the save fails", async () => {
    mocks.stored = [INDEXER]
    let fail: (error: Error) => void = () => {}
    mocks.updateResult = () => new Promise((_resolve, reject) => { fail = reject })
    renderPage()

    const toggle = await screen.findByRole("switch", { name: "kit.enabled" })
    fireEvent.click(toggle)
    await waitFor(() => expect([toggle.getAttribute("aria-checked"), toggle.getAttribute("aria-busy")]).toEqual(["false", "true"]))

    mocks.stored = [INDEXER]
    await act(async () => fail(new Error("indexer is unreachable")))

    await waitFor(() => expect(screen.getByRole("switch", { name: "kit.enabled" }).getAttribute("aria-checked")).toBe("true"))
    expect(mocks.toastError).toHaveBeenCalledWith("indexers.dialog.toast.failedEdit", { description: "indexer is unreachable" })
  })

  it("counts each filter value over the indexers that the other groups let through, and clears all three groups", async () => {
    mocks.stored = [
      { ...INDEXER, id: 1, name: "Alpha", backend: "jackett", enabled: true, last_test_status: "ok" },
      { ...INDEXER, id: 2, name: "Bravo", backend: "prowlarr", enabled: true, last_test_status: "error" },
      { ...INDEXER, id: 3, name: "Charlie", backend: "native", enabled: false, last_test_status: "" },
      { ...INDEXER, id: 4, name: "Delta", backend: "jackett", enabled: false, last_test_status: "error" },
    ]
    renderPage()
    await screen.findByText("Alpha")

    const trigger = screen.getByRole("button", { name: /indexers\.table\.sortAndFilter/ })
    fireEvent.click(trigger)
    const bar = (name: string) => within(screen.getByRole("tablist", { name })).getAllByRole("tab").map((tab) => tab.textContent)
    const pick = (name: RegExp) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 })
    const shown = () => ["Alpha", "Bravo", "Charlie", "Delta"].filter((name) => screen.queryByText(name))

    expect(bar("indexers.table.filterStatus")).toEqual(["listFilter.all 4", "indexers.table.filterEnabled 2", "indexers.table.filterDisabled 2"])
    expect(bar("indexers.table.filterTestStatus")).toEqual(["listFilter.all 4", "indexers.table.working 1", "indexers.table.failed 2", "indexers.table.untested 1"])
    expect(bar("indexers.table.filterBackend")).toEqual(["listFilter.all 4", "indexers.table.filterJackett 2", "indexers.table.filterProwlarr 1", "indexers.table.filterNative 1"])
    expect(trigger.textContent).toBe("indexers.table.sortAndFilter")

    pick(/^indexers\.table\.failed/)
    expect(shown()).toEqual(["Bravo", "Delta"])
    expect(trigger.textContent).toBe("indexers.table.sortAndFilter1")
    expect(bar("indexers.table.filterStatus")).toEqual(["listFilter.all 2", "indexers.table.filterEnabled 1", "indexers.table.filterDisabled 1"])
    expect(bar("indexers.table.filterTestStatus")).toEqual(["listFilter.all 4", "indexers.table.working 1", "indexers.table.failed 2", "indexers.table.untested 1"])
    expect(bar("indexers.table.filterBackend")).toEqual(["listFilter.all 2", "indexers.table.filterJackett 1", "indexers.table.filterProwlarr 1", "indexers.table.filterNative 0"])

    pick(/^indexers\.table\.filterDisabled/)
    pick(/^indexers\.table\.filterJackett/)
    expect(shown()).toEqual(["Delta"])
    expect(trigger.textContent).toBe("indexers.table.sortAndFilter3")

    fireEvent.click(screen.getByRole("button", { name: "indexers.table.clearFilters" }))
    expect(shown()).toEqual(["Alpha", "Bravo", "Charlie", "Delta"])
    expect(trigger.textContent).toBe("indexers.table.sortAndFilter")
    expect(screen.getAllByRole("tab", { selected: true }).map((tab) => tab.textContent)).toEqual(["listFilter.all 4", "listFilter.all 4", "listFilter.all 4"])
  })

  it("keeps Clear filters off until the saved settings have loaded, so the server picks are not overwritten", async () => {
    _resetClientSettingsForTests()
    localStorage.setItem("qui-list-filter:indexers-test", JSON.stringify("error"))
    mocks.stored = [
      { ...INDEXER, id: 1, name: "Alpha", last_test_status: "ok" },
      { ...INDEXER, id: 2, name: "Bravo", last_test_status: "error" },
    ]
    renderPage()
    await screen.findByText("Bravo")

    const trigger = screen.getByRole("button", { name: /indexers\.table\.sortAndFilter/ })
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole("button", { name: "indexers.table.clearFilters" }))
    expect(trigger.textContent).toBe("indexers.table.sortAndFilter1")

    const server = { "qui-list-filter:indexers-test": JSON.stringify("error") }
    act(() => {
      applyServerSettings(server)
      seedAndMarkReady(server)
    })
    fireEvent.click(screen.getByRole("button", { name: "indexers.table.clearFilters" }))
    expect(trigger.textContent).toBe("indexers.table.sortAndFilter")
    expect(screen.queryByText("Alpha")).not.toBeNull()
  })

  it("removes a deleted indexer before the server answers, and puts it back with the server's reason when the delete fails", async () => {
    mocks.stored = [{ ...INDEXER, id: 1, name: "Alpha" }, { ...INDEXER, id: 2, name: "Bravo" }]
    let failDelete: (error: Error) => void = () => {}
    mocks.deleteTorznabIndexer.mockImplementation(() => new Promise((_resolve, reject) => { failDelete = reject }))
    renderPage()
    await screen.findByText("Alpha")

    const row = screen.getByRole("listitem", { name: "Alpha" })
    fireEvent.pointerDown(within(row).getByRole("button", { name: "kit.moreActions" }), { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByRole("menuitem", { name: "indexers.table.tooltipDelete" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "indexers.table.tooltipDelete" }))

    await waitFor(() => expect(screen.queryByText("Alpha")).toBeNull())
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(screen.getByText("Bravo")).toBeTruthy()

    await act(async () => failDelete(new Error("indexer is in use")))

    expect(await screen.findByText("Alpha")).toBeTruthy()
    expect(mocks.toastError).toHaveBeenCalledWith("indexer is in use")
  })
})
