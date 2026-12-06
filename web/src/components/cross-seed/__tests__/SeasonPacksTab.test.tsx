/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  settings: {
    seasonPackEnabled: true,
    seasonPackAutomationEnabled: false,
    seasonPackSkipRepackCompare: true,
    seasonPackSimplifyHdrCompare: false,
    seasonPackSimplifyWebCompare: false,
    seasonPackSkipYearCompare: false,
    seasonPackCoverageThreshold: 0.75,
    seasonPackTags: ["cross-seed", "season-pack"],
    seasonPackCategory: "tv",
    seasonPackCategoryRules: [],
    seasonPackTvdbApiKey: "key",
    seasonPackTvdbPin: "",
    rssAutomationTags: ["rss"],
  },
  patchSettings: vi.fn(),
  listRuns: vi.fn(),
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({
    t: (key: string, options?: unknown) =>
      options && typeof options === "object" ? `${key}:${Object.values(options).join(",")}` : key,
    i18n: { language: "en" },
  }),
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/components/ui/field-help", () => ({
  FieldHelp: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}))
vi.mock("@/components/cross-seed/SeasonPackCategoryRulesEditor", () => ({
  SeasonPackCategoryRulesEditor: ({ onChange }: { onChange: (rules: SeasonPackCategoryRule[]) => void }) => (
    <button type="button" data-testid="rules-editor" onClick={() => onChange([{ resolution: "2160p", source: "web", category: " tv-4k " }])}>
      add rule
    </button>
  ),
}))
vi.mock("@/hooks/useDateTimeFormatters", () => ({
  useDateTimeFormatters: () => ({ formatDate: (date: Date) => date.toISOString() }),
}))
vi.mock("@/lib/api", () => ({
  api: {
    getInstances: () => Promise.resolve([]),
    listSeasonPackRuns: mocks.listRuns,
    patchCrossSeedSettings: mocks.patchSettings,
  },
}))

import type { CrossSeedAutomationSettings, SeasonPackCategoryRule, SeasonPackRun } from "@/types"
import { TooltipProvider } from "@/components/ui/tooltip"
import { _resetClientSettingsForTests, applyServerSettings, seedAndMarkReady } from "@/lib/client-settings"
import { CROSS_SEED_SETTINGS_KEY, useCrossSeedSettings } from "@/hooks/useCrossSeedSettings"
import { SeasonPacksTab } from "../SeasonPacksTab"

beforeEach(() => {
  _resetClientSettingsForTests()
  seedAndMarkReady({})
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

function renderTab(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <SeasonPacksTab settings={mocks.settings as unknown as CrossSeedAutomationSettings} />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

function makeRun(id: number, status: SeasonPackRun["status"]): SeasonPackRun {
  return {
    id,
    torrentName: `Pack.${status}.${id}`,
    phase: status === "applied" || status === "failed" ? "apply" : "check",
    status,
    reason: "",
    message: "",
    matchedEpisodes: 0,
    totalEpisodes: 0,
    coverage: 0,
    createdAt: "2026-10-31T12:00:00Z",
  }
}

async function openRunsPanel() {
  fireEvent.click(await screen.findByText("seasonPackRuns.title"))
}

function tab(name: RegExp) {
  return screen.getByRole("tab", { name })
}

const pick = (name: RegExp) => fireEvent.mouseDown(tab(name), { button: 0 })
const pickedTab = () => screen.getByRole("tab", { selected: true }).textContent
const tabNames = () => screen.getAllByRole("tab").map(element => element.textContent)

describe("SeasonPacksTab season pack runs", () => {
  it("leaves Refresh in reach while the runs refresh on their own, and holds it back during a refresh that the user starts", async () => {
    const runs = [makeRun(1, "applied")]
    mocks.listRuns.mockResolvedValue(runs)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    renderTab(client)
    await openRunsPanel()
    await screen.findByText("Pack.applied.1")
    const refresh = screen.getByRole<HTMLButtonElement>("button", { name: "seasonPackRuns.refresh" })
    let answer: (runs: SeasonPackRun[]) => void = () => {}
    const hold = () => mocks.listRuns.mockReturnValueOnce(new Promise<SeasonPackRun[]>((resolve) => { answer = resolve }))

    hold()
    void client.invalidateQueries()
    await waitFor(() => expect(mocks.listRuns).toHaveBeenCalledTimes(2))
    expect(refresh.disabled).toBe(false)
    answer(runs)
    await waitFor(() => expect(client.isFetching()).toBe(0))

    hold()
    fireEvent.click(refresh)
    await waitFor(() => expect(refresh.disabled).toBe(true))
    answer(runs)
    await waitFor(() => expect(refresh.disabled).toBe(false))
  })

  it("loads the runs and ends Refresh once the network is back after a click offline", async () => {
    mocks.listRuns.mockResolvedValue([makeRun(1, "applied")])
    act(() => onlineManager.setOnline(false))
    try {
      renderTab()
      await openRunsPanel()
      const refresh = screen.getByRole<HTMLButtonElement>("button", { name: "seasonPackRuns.refresh" })
      fireEvent.click(refresh)
      await waitFor(() => expect(refresh.disabled).toBe(true))
      act(() => onlineManager.setOnline(true))

      await screen.findByText("Pack.applied.1")
      await waitFor(() => expect(refresh.disabled).toBe(false))
    } finally {
      onlineManager.setOnline(true)
    }
  })

  it("opens on All with a count on each status, and one click on Failed shows only the failed runs", async () => {
    mocks.listRuns.mockResolvedValue([
      makeRun(1, "applied"),
      makeRun(2, "failed"),
      makeRun(3, "failed"),
      makeRun(4, "skipped"),
      makeRun(5, "ready_no_threshold"),
    ])
    renderTab()
    await openRunsPanel()

    await screen.findByText("Pack.failed.2")
    expect(mocks.listRuns).toHaveBeenCalledWith({ limit: 400 })
    expect(screen.getByRole("tablist", { name: "seasonPackRuns.statusFilter" })).toBeTruthy()
    expect(tabNames()).toEqual([
      "listFilter.all 5",
      "seasonPackRuns.statusLabels.applied 1",
      "seasonPackRuns.statusLabels.ready 1",
      "seasonPackRuns.statusLabels.skipped 1",
      "seasonPackRuns.statusLabels.failed 2",
    ])
    expect(pickedTab()).toBe("listFilter.all 5")
    for (const name of ["Pack.applied.1", "Pack.failed.3", "Pack.skipped.4", "Pack.ready_no_threshold.5"]) {
      expect(screen.getByText(name)).not.toBeNull()
    }

    pick(/^seasonPackRuns\.statusLabels\.failed/)
    expect(pickedTab()).toBe("seasonPackRuns.statusLabels.failed 2")
    expect(screen.getByText("Pack.failed.2")).not.toBeNull()
    expect(screen.getByText("Pack.failed.3")).not.toBeNull()
    expect(screen.queryByText("Pack.applied.1")).toBeNull()
    expect(screen.queryByText("Pack.skipped.4")).toBeNull()

    pick(/^seasonPackRuns\.statusLabels\.ready/)
    expect(screen.getByText("Pack.ready_no_threshold.5")).not.toBeNull()
    expect(screen.queryByText("Pack.failed.2")).toBeNull()
  })

  it("counts only the runs that match the name search", async () => {
    mocks.listRuns.mockResolvedValue([makeRun(1, "failed"), makeRun(2, "failed"), makeRun(3, "skipped"), makeRun(4, "applied")])
    renderTab()
    await openRunsPanel()
    await screen.findByText("Pack.failed.1")

    fireEvent.change(screen.getByPlaceholderText("seasonPackRuns.filterByName"), { target: { value: "failed" } })

    expect(tabNames()).toEqual([
      "listFilter.all 2",
      "seasonPackRuns.statusLabels.applied 0",
      "seasonPackRuns.statusLabels.ready 0",
      "seasonPackRuns.statusLabels.skipped 0",
      "seasonPackRuns.statusLabels.failed 2",
    ])
    expect(screen.queryByText("Pack.skipped.3")).toBeNull()
  })

  it("offers to show all the runs that match the search when the pick shows none", async () => {
    mocks.listRuns.mockResolvedValue([makeRun(1, "failed"), makeRun(2, "failed"), makeRun(3, "skipped")])
    renderTab()
    await openRunsPanel()
    await screen.findByText("Pack.failed.1")

    pick(/^seasonPackRuns\.statusLabels\.skipped/)
    fireEvent.change(screen.getByPlaceholderText("seasonPackRuns.filterByName"), { target: { value: "failed" } })

    await screen.findByText(/seasonPackRuns\.noMatches/)
    fireEvent.click(screen.getByRole("button", { name: "seasonPackRuns.showAll:2" }))

    expect(pickedTab()).toBe("listFilter.all 2")
    expect(screen.getByText("Pack.failed.1")).not.toBeNull()
    expect(screen.getByText("Pack.failed.2")).not.toBeNull()
  })

  it("takes no click on Show all before the saved settings have loaded, so the pick from the server still shows", async () => {
    _resetClientSettingsForTests()
    localStorage.setItem("qui-list-filter:season-pack-runs", JSON.stringify("skipped"))
    mocks.listRuns.mockResolvedValue([makeRun(1, "failed")])
    renderTab()
    await openRunsPanel()
    await screen.findByText(/seasonPackRuns\.noMatches/)

    fireEvent.click(screen.getByRole("button", { name: "seasonPackRuns.showAll:1" }))
    expect(pickedTab()).toBe("seasonPackRuns.statusLabels.skipped 0")

    const server = { "qui-list-filter:season-pack-runs": JSON.stringify("failed") }
    act(() => {
      applyServerSettings(server)
      seedAndMarkReady(server)
    })
    expect(pickedTab()).toBe("seasonPackRuns.statusLabels.failed 1")
    expect(screen.getByText("Pack.failed.1")).not.toBeNull()
  })

  it("offers no link when no run matches the search", async () => {
    mocks.listRuns.mockResolvedValue([makeRun(1, "failed")])
    renderTab()
    await openRunsPanel()
    await screen.findByText("Pack.failed.1")

    fireEvent.change(screen.getByPlaceholderText("seasonPackRuns.filterByName"), { target: { value: "nothing" } })

    await screen.findByText(/seasonPackRuns\.noMatches/)
    expect(screen.queryByRole("button", { name: /seasonPackRuns\.showAll/ })).toBeNull()
  })
})

describe("SeasonPacksTab save", () => {
  it("sends every season pack field and nothing else", async () => {
    mocks.patchSettings.mockResolvedValue(mocks.settings)
    mocks.listRuns.mockResolvedValue([])
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = render(
      <QueryClientProvider client={client}>
        <SeasonPacksTab settings={mocks.settings as unknown as CrossSeedAutomationSettings} />
      </QueryClientProvider>
    )

    const threshold = await waitFor(() => {
      const input = container.querySelector<HTMLInputElement>("#season-pack-threshold")
      if (!input) throw new Error("card not mounted yet")
      return input
    })
    fireEvent.change(threshold, { target: { value: "90" } })
    fireEvent.click(screen.getByRole("switch", { name: "rules.seasonPack.enableAutomation" }))
    fireEvent.click(screen.getByRole("button", { name: "rules.saveChanges" }))

    await waitFor(() => expect(mocks.patchSettings).toHaveBeenCalledTimes(1))
    expect(mocks.patchSettings).toHaveBeenCalledWith({
      seasonPackEnabled: true,
      seasonPackAutomationEnabled: true,
      seasonPackSkipRepackCompare: true,
      seasonPackSimplifyHdrCompare: false,
      seasonPackSimplifyWebCompare: false,
      seasonPackSkipYearCompare: false,
      seasonPackCoverageThreshold: 0.9,
      seasonPackTags: ["cross-seed", "season-pack"],
      seasonPackCategory: "tv",
      seasonPackCategoryRules: [],
      seasonPackTvdbApiKey: undefined,
      seasonPackTvdbPin: undefined,
    })
  })

  it("shows no unsaved change after a new TVDB key saves, though the server answers with the key hidden", async () => {
    const saved = { ...mocks.settings, seasonPackTvdbApiKey: "<redacted>" }
    mocks.patchSettings.mockResolvedValue(saved)
    mocks.listRuns.mockResolvedValue([])
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(CROSS_SEED_SETTINGS_KEY, saved)
    function Live() {
      const { data } = useCrossSeedSettings()
      return data ? <SeasonPacksTab settings={data} /> : null
    }
    const { container } = render(
      <QueryClientProvider client={client}>
        <Live />
      </QueryClientProvider>
    )

    const key = await waitFor(() => {
      const input = container.querySelector<HTMLInputElement>("#season-pack-tvdb-api-key")
      if (!input) throw new Error("card not mounted yet")
      return input
    })
    fireEvent.change(key, { target: { value: "new-key" } })
    expect(screen.getByText("form.unsaved")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "rules.saveChanges" }))

    await waitFor(() => expect(mocks.patchSettings).toHaveBeenCalledWith(expect.objectContaining({ seasonPackTvdbApiKey: "new-key" })))
    await waitFor(() => expect(screen.queryByText("form.unsaved")).toBeNull())
  })

  it("shows no unsaved change once a category rule saves, though the server answers with it tidied", async () => {
    const stored = { ...mocks.settings, seasonPackTvdbApiKey: "<redacted>" }
    mocks.patchSettings.mockResolvedValue({ ...stored, seasonPackCategoryRules: [{ resolution: "2160p", source: "WEB", category: "tv-4k" }] })
    mocks.listRuns.mockResolvedValue([])
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(CROSS_SEED_SETTINGS_KEY, stored)
    function Live() {
      const { data } = useCrossSeedSettings()
      return data ? <SeasonPacksTab settings={data} /> : null
    }
    render(
      <QueryClientProvider client={client}>
        <Live />
      </QueryClientProvider>
    )

    fireEvent.click(await screen.findByRole("button", { name: "add rule" }))
    expect(screen.getByText("form.unsaved")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "rules.saveChanges" }))

    await waitFor(() => expect(mocks.patchSettings).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByText("form.unsaved")).toBeNull())
  })
})
