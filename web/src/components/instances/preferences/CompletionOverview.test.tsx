/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { api } from "@/lib/api"
import type { Instance, InstanceCrossSeedCompletionSettings } from "@/types"

const mocks = vi.hoisted(() => ({
  instances: { instances: [{ id: 1, name: "music", isActive: true }] },
  updateSettings: vi.fn(),
  indexers: vi.fn(),
  gazelleSites: vi.fn(),
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/hooks/useInstances", () => ({
  useInstances: () => mocks.instances as unknown as { instances: Instance[] },
}))
vi.mock("@/lib/api", () => ({
  api: {
    getInstanceCompletionSettings: () => Promise.resolve({
      instanceId: 1,
      enabled: true,
      categories: [],
      tags: [],
      excludeCategories: [],
      excludeTags: [],
      indexerIds: [],
      gazelleSites: ["redacted.sh"],
      bypassTorznabCache: false,
      delaySeconds: 0,
    }),
    getCategories: () => Promise.resolve({}),
    getTags: () => Promise.resolve([]),
    listTorznabIndexers: mocks.indexers,
    getCrossSeedGazelleSites: mocks.gazelleSites,
    updateInstanceCompletionSettings: mocks.updateSettings,
  },
}))

import { CompletionOverview } from "./CompletionOverview"

describe("CompletionOverview", () => {
  beforeEach(() => {
    mocks.indexers.mockResolvedValue([
      { id: 7, name: "Music Indexer", enabled: true, priority: 0 },
      { id: 8, name: "Redacted", enabled: true, priority: 0 },
    ])
    mocks.gazelleSites.mockResolvedValue([
      { site: "redacted.sh", name: "Redacted (API)", shortName: "RED", indexerId: -1001, active: true, replacedIndexerIds: [8] },
      { site: "orpheus.network", name: "Orpheus (API)", shortName: "OPS", indexerId: -1002, active: true, replacedIndexerIds: [] },
    ])
  })

  it("says in the Indexers field that no indexers are set up when there are none to pick", async () => {
    mocks.indexers.mockResolvedValue([])
    mocks.gazelleSites.mockResolvedValue([])
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <CompletionOverview />
        </TooltipProvider>
      </QueryClientProvider>
    )

    fireEvent.click(await screen.findByText("music"))
    expect(await screen.findByText("crossseed:automation.noIndexersConfigured")).toBeTruthy()
    expect(screen.queryByText("preferences.completionOverview.allIndexersSearched")).toBeNull()
  })

  it("shows a saved RED-only pick in the picker and saves it back whole", async () => {
    mocks.updateSettings.mockImplementation((_id: number, settings: object) => Promise.resolve({ instanceId: 1, ...settings }))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <CompletionOverview />
        </TooltipProvider>
      </QueryClientProvider>
    )

    fireEvent.click(await screen.findByText("music"))
    expect(await screen.findByText("Redacted (API)")).toBeTruthy()
    expect(screen.getByText("preferences.completionOverview.selectedIndexers")).toBeTruthy()

    const toggle = screen.getAllByRole("switch")[0]
    await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false))
    fireEvent.click(toggle)

    await waitFor(() => expect(mocks.updateSettings).toHaveBeenCalledTimes(1))
    expect(mocks.updateSettings.mock.calls[0][1]).toMatchObject({ enabled: false, indexerIds: [], gazelleSites: ["redacted.sh"] })
  })

  it("flips the switch before the server answers, and flips it back when the save fails", async () => {
    let reject: (error: Error) => void = () => {}
    mocks.updateSettings.mockReset()
    mocks.updateSettings.mockImplementation(() => new Promise((_resolve, rejectSave) => { reject = rejectSave }))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <CompletionOverview />
        </TooltipProvider>
      </QueryClientProvider>
    )

    const toggle = await screen.findByRole("switch")
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"))
    fireEvent.click(toggle)

    await waitFor(() => expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("false"))
    expect(screen.getByRole("switch").getAttribute("aria-busy")).toBe("true")
    reject(new Error("boom"))
    await waitFor(() => expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true"))
  })

  it("marks a row Unsaved while its values differ from the saved ones", async () => {
    mocks.updateSettings.mockReset()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <CompletionOverview />
        </TooltipProvider>
      </QueryClientProvider>
    )

    fireEvent.click(await screen.findByText("music"))
    const delay = await screen.findByLabelText("preferences.completionOverview.searchDelay")
    expect(screen.queryByText("crossseed:form.unsavedShort")).toBeNull()

    fireEvent.change(delay, { target: { value: "30" } })
    expect(screen.getByText("crossseed:form.unsavedShort")).toBeTruthy()

    fireEvent.change(delay, { target: { value: "0" } })
    expect(screen.queryByText("crossseed:form.unsavedShort")).toBeNull()
  })

  it("keeps an edit made while the switch that turns it on is still saving", async () => {
    vi.spyOn(api, "getInstanceCompletionSettings").mockResolvedValue({
      instanceId: 1, enabled: false, categories: [], tags: [], excludeCategories: [], excludeTags: [],
      indexerIds: [], gazelleSites: [], bypassTorznabCache: false, delaySeconds: 0,
    })
    let answer: (settings: InstanceCrossSeedCompletionSettings) => void = () => {}
    mocks.updateSettings.mockReset()
    mocks.updateSettings.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <CompletionOverview />
        </TooltipProvider>
      </QueryClientProvider>
    )

    fireEvent.click(await screen.findByText("music"))
    const toggle = await screen.findByRole("switch", { name: "music" })
    await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false))
    fireEvent.click(toggle)
    fireEvent.change(await screen.findByLabelText("preferences.completionOverview.searchDelay"), { target: { value: "30" } })

    answer({ instanceId: 1, ...mocks.updateSettings.mock.calls[0][1] })
    await waitFor(() => expect(screen.getByRole("switch", { name: "music" }).getAttribute("aria-busy")).toBeNull())
    expect(screen.getByLabelText<HTMLInputElement>("preferences.completionOverview.searchDelay").value).toBe("30")
  })
  it("shows the switch as the server stores it when a Save is clicked while the switch still saves and the switch save fails", async () => {
    let stored: InstanceCrossSeedCompletionSettings = {
      instanceId: 1, enabled: false, categories: [], tags: [], excludeCategories: [], excludeTags: [],
      indexerIds: [], gazelleSites: [], bypassTorznabCache: false, delaySeconds: 0,
    }
    vi.spyOn(api, "getInstanceCompletionSettings").mockImplementation(() => Promise.resolve(stored))
    let failToggle: (error: Error) => void = () => {}
    mocks.updateSettings.mockReset()
    mocks.updateSettings.mockImplementationOnce(() => new Promise((_resolve, reject) => { failToggle = reject }))
    mocks.updateSettings.mockImplementation((_id: number, settings: Omit<InstanceCrossSeedCompletionSettings, "instanceId">) => {
      stored = { instanceId: 1, ...settings }
      return Promise.resolve(stored)
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <CompletionOverview />
        </TooltipProvider>
      </QueryClientProvider>
    )

    fireEvent.click(await screen.findByText("music"))
    const toggle = await screen.findByRole("switch", { name: "music" })
    await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false))
    fireEvent.click(toggle)
    fireEvent.change(await screen.findByLabelText("preferences.completionOverview.searchDelay"), { target: { value: "30" } })
    fireEvent.click(screen.getByRole("button", { name: "preferences.completionOverview.saveChanges" }))
    await Promise.resolve()

    failToggle(new Error("boom"))
    await waitFor(() => expect(screen.getByRole("switch", { name: "music" }).getAttribute("aria-busy")).toBeNull())
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(screen.getByRole("switch", { name: "music" }).getAttribute("aria-checked")).toBe(String(stored.enabled))
  })
})
