/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render as renderTree, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactElement } from "react"
import { TooltipProvider } from "@/components/ui/tooltip"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import type { Instance, InstanceReannounceActivity, InstanceReannounceSettings } from "@/types"

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>()
  const translation = {
    t: (key: string, opts?: Record<string, unknown>) => opts ? `${key}(${Object.values(opts).join(",")})` : key,
    i18n: { language: "en", resolvedLanguage: "en" },
  }
  return {
    ...actual,
    Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
    useTranslation: () => translation,
  }
})

vi.mock("@/components/instances/preferences/ReannounceEnableWarning", () => ({
  ReannounceEnableWarningDialog: () => null,
}))

vi.mock("@/components/instances/preferences/SettingsSummary", () => ({
  SettingsSummary: ({ parts }: { parts: string[] }) => <span data-testid="settings-summary">{JSON.stringify(parts)}</span>,
}))

const { toggle, pending } = vi.hoisted(() => ({
  toggle: { mutate: vi.fn() },
  pending: new Set<number>(),
}))

vi.mock("@/components/instances/preferences/use-reannounce-settings", () => ({
  reannounceToggleKey: ["instances", "reannounce", "toggle"],
  useToggleReannounce: () => toggle,
  prefetchReannounceScope: () => {},
}))

vi.mock("@/components/kit/use-pending-ids", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/kit/use-pending-ids")>()
  return {
    usePendingIds: (key: readonly unknown[]) => key.includes("toggle") ? pending : actual.usePendingIds(key),
  }
})

const { instancesQuery, activityQueries, queryClient, formatters } = vi.hoisted(() => {
  const settings = {
    enabled: true,
    initialWaitSeconds: 15,
    reannounceIntervalSeconds: 7,
    maxAgeSeconds: 600,
    maxRetries: 50,
    aggressive: true,
    monitorAll: true,
    excludeCategories: false,
    categories: [],
    excludeTags: false,
    tags: [],
    excludeTrackers: false,
    trackers: [],
  }
  const instance = {
    id: 1,
    name: "seedbox-europe-west-archive-01",
    host: "http://127.0.0.1:8080",
    isActive: true,
    reannounceSettings: settings,
  }
  return {
    instancesQuery: { instances: [instance as unknown as Instance], isLoading: false },
    activityQueries: [{ data: [] as InstanceReannounceActivity[], isFetching: false, isLoading: false, isError: false }],
    queryClient: { invalidateQueries: vi.fn() },
    formatters: { formatISOTimestamp: (value: string) => value },
  }
})

vi.mock("@/hooks/useInstances", () => ({
  useInstances: () => instancesQuery,
}))

vi.mock("@/contexts/SyncStreamContext", () => ({
  useActivityStream: () => {},
}))

vi.mock("@/hooks/useDateTimeFormatters", () => ({
  useDateTimeFormatters: () => formatters,
}))

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>()
  return {
    ...actual,
    useQueries: () => activityQueries,
    useQueryClient: () => queryClient,
  }
})

import { ReannounceOverview } from "@/components/instances/preferences/ReannounceOverview"

const baseSettings = instancesQuery.instances[0].reannounceSettings
const baseInstances = instancesQuery.instances
const baseActivityQueries = [...activityQueries]

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  toggle.mutate.mockClear()
  pending.clear()
  instancesQuery.instances = baseInstances
  instancesQuery.instances[0].reannounceSettings = baseSettings
  activityQueries.splice(0, activityQueries.length, ...baseActivityQueries)
})

function render(tree: ReactElement) {
  return renderTree(<QueryClientProvider client={new QueryClient()}>{tree}</QueryClientProvider>)
}

function renderExpanded() {
  const view = render(
    <TooltipProvider>
      <ReannounceOverview />
    </TooltipProvider>
  )
  fireEvent.click(view.getByRole("button", { name: "preferences.reannounceOverview.expand" }))
  return view
}

describe("ReannounceOverview instance card", () => {
  it("passes one settings summary pair per setting", () => {
    const { getByTestId } = renderExpanded()

    expect(JSON.parse(getByTestId("settings-summary").textContent!)).toEqual([
      "preferences.reannounceOverview.summaryWait(15)",
      "preferences.reannounceOverview.summaryRetry(7)",
      "preferences.reannounceOverview.summaryMax(50)",
      "preferences.reannounceOverview.summaryQuick",
    ])
  })

  it("shows the not configured text when the instance has no reannounce settings", () => {
    instancesQuery.instances[0].reannounceSettings = undefined as unknown as InstanceReannounceSettings
    const { container } = renderExpanded()

    const summary = Array.from(container.querySelectorAll("p")).find((el) => el.textContent === "preferences.reannounceOverview.notConfigured")
    expect(summary).toBeDefined()
    expect(summary!.querySelector("span")).toBeNull()
  })
})

describe("ReannounceOverview switch", () => {
  function renderTwo() {
    instancesQuery.instances = [
      { ...baseInstances[0], id: 1, name: "seedbox" },
      { ...baseInstances[0], id: 2, name: "archive" },
    ]
    activityQueries.splice(0, activityQueries.length, ...baseActivityQueries, ...baseActivityQueries)
    return render(
      <TooltipProvider>
        <ReannounceOverview />
      </TooltipProvider>
    )
  }

  it("turns one row off at once, and leaves the switch of the other row usable while it saves", () => {
    renderTwo()
    const [seedbox] = screen.getAllByRole("switch")

    fireEvent.click(seedbox)
    expect(toggle.mutate).toHaveBeenCalledWith(expect.objectContaining({ id: 1, settings: expect.objectContaining({ enabled: false }) }), expect.anything())

    pending.add(1)
    cleanup()
    renderTwo()
    const [busy, other] = screen.getAllByRole("switch")
    expect(busy.getAttribute("aria-busy")).toBe("true")
    expect(other.hasAttribute("disabled")).toBe(false)
    fireEvent.click(busy)
    expect(toggle.mutate).toHaveBeenCalledTimes(1)
    fireEvent.click(other)
    expect(toggle.mutate).toHaveBeenLastCalledWith(expect.objectContaining({ id: 2 }), expect.anything())
  })
})

describe("ReannounceOverview refresh", () => {
  it("leaves Refresh in reach while the activity refreshes on its own, and holds it back during a refresh that the user starts", async () => {
    activityQueries.splice(0, activityQueries.length, { ...baseActivityQueries[0], isFetching: true })
    let finish = () => {}
    queryClient.invalidateQueries.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve }))
    renderExpanded()
    const refresh = screen.getByRole<HTMLButtonElement>("button", { name: "preferences.reannounceOverview.form.refresh" })

    expect(refresh.disabled).toBe(false)

    fireEvent.click(refresh)
    await waitFor(() => expect(refresh.disabled).toBe(true))
    finish()
    await waitFor(() => expect(refresh.disabled).toBe(false))
  })
})

describe("ReannounceOverview activity", () => {
  const event = (instanceId: number, outcome: InstanceReannounceActivity["outcome"], torrentName: string, minute: number): InstanceReannounceActivity => ({
    instanceId, outcome, torrentName, hash: `${instanceId}${minute}`.padEnd(40, "a"), timestamp: `2026-12-01T10:${String(minute).padStart(2, "0")}:00Z`,
  })
  const first = ["Good.Show.S01-GRP", "Bad.Show.S02-GRP", "Fine.Film.2020-GRP", "Busy.Show.S03-GRP"]
  const second = ["Archive.Show.S04-GRP", "Archive.Film.2019-GRP"]

  const firstEvents = [event(1, "succeeded", first[0], 1), event(1, "failed", first[1], 2), event(1, "skipped", first[2], 3), event(1, "started", first[3], 4)]

  function renderTwoInstances(firstData = firstEvents) {
    instancesQuery.instances = [
      { ...baseInstances[0], id: 1, name: "seedbox" },
      { ...baseInstances[0], id: 2, name: "archive" },
    ]
    activityQueries.splice(0, activityQueries.length,
      { data: firstData, isFetching: false, isLoading: false, isError: false },
      { data: [event(2, "failed", second[0], 1), event(2, "succeeded", second[1], 2)], isFetching: false, isLoading: false, isError: false }
    )
    const view = render(
      <TooltipProvider>
        <ReannounceOverview />
      </TooltipProvider>
    )
    for (const button of screen.getAllByRole("button", { name: "preferences.reannounceOverview.expand" })) fireEvent.click(button)
    return view
  }

  const bars = () => screen.getAllByRole("tablist", { name: "preferences.reannounceOverview.outcomeFilter" })
  const pick = (bar: number, name: RegExp) => fireEvent.mouseDown(within(bars()[bar]).getByRole("tab", { name }), { button: 0 })
  const picked = (bar: number) => within(bars()[bar]).getByRole("tab", { selected: true }).textContent
  const shown = (names: string[]) => names.filter(name => screen.queryByText(name) !== null)

  it("opens on All with every outcome, and shows only the events of the one outcome that the user picks", () => {
    renderTwoInstances()

    expect(within(bars()[0]).getAllByRole("tab").map(tab => tab.textContent)).toEqual([
      "listFilter.all 4",
      "preferences.reannounceOverview.outcomes.succeeded 1",
      "preferences.reannounceOverview.outcomes.failed 1",
      "preferences.reannounceOverview.outcomes.skipped 1",
      "preferences.reannounceOverview.outcomes.started 1",
    ])
    expect(shown(first)).toEqual(first)

    for (const [outcome, name] of [["succeeded", first[0]], ["failed", first[1]], ["skipped", first[2]], ["started", first[3]]]) {
      pick(0, new RegExp(`outcomes\\.${outcome}`))
      expect(shown(first)).toEqual([name])
    }
    expect(screen.queryByText(/hideSkipped|showSkipped/)).toBeNull()
  })

  it("keeps the pick of each instance apart, also after the page opens again", () => {
    const view = renderTwoInstances()

    pick(0, /outcomes\.failed/)
    expect(picked(1)).toBe("listFilter.all 2")
    expect(shown(second)).toEqual(second)
    pick(1, /outcomes\.succeeded/)
    expect(picked(0)).toBe("preferences.reannounceOverview.outcomes.failed 1")

    view.unmount()
    renderTwoInstances()
    expect(picked(0)).toBe("preferences.reannounceOverview.outcomes.failed 1")
    expect(picked(1)).toBe("preferences.reannounceOverview.outcomes.succeeded 1")
    expect(shown([...first, ...second])).toEqual([first[1], second[1]])
  })

  it("shows the rows of the picked outcome 50 at a time, up to its count", () => {
    renderTwoInstances(Array.from({ length: 60 }, (_, minute) => event(1, "failed", `Lost.Show.S${String(minute).padStart(2, "0")}-GRP`, minute)))

    pick(0, /outcomes\.failed/)
    expect(picked(0)).toBe("preferences.reannounceOverview.outcomes.failed 60")
    expect(screen.getAllByText(/^Lost\.Show/)).toHaveLength(50)
    fireEvent.click(screen.getByRole("button", { name: "preferences.reannounceOverview.loadMore(10)" }))
    expect(screen.getAllByText(/^Lost\.Show/)).toHaveLength(60)
    expect(screen.queryByRole("button", { name: /loadMore/ })).toBeNull()
  })
})
