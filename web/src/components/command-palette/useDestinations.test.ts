/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, cleanup, renderHook } from "@testing-library/react"
import { Circle } from "lucide-react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { closeProblemReport, readProblemReportOpenState } from "@/components/problem-reports/open"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import { shortcutSettingKey } from "@/lib/shortcuts/effective-set"
import { resetEffectiveShortcutsForTests, writeStoredCommandShortcuts } from "@/lib/shortcuts/store"
import { findEntry, searchEntries } from "./palette"
import { useDestinations } from "./useDestinations"

const fixture = vi.hoisted(() => ({
  instances: { instances: [{ id: 1, name: "seedbox", isActive: true, connected: true }, { id: 2, name: "archive", isActive: true, connected: true }] },
  location: { pathname: "/instances/1", search: { q: "amber" } as Record<string, unknown> },
  layoutRoute: { state: { showInstanceControls: true, instanceId: 1 } },
  incognito: [false, () => {}] as [boolean, (value: boolean) => void],
  navigate: vi.fn(),
  router: { preloadRoute: vi.fn(() => Promise.resolve(undefined)) },
  navigateWithSearch: vi.fn(),
  translation: { t: (key: string) => key },
  problemReportsAvailable: true,
}))

vi.mock("react-i18next", () => ({ useTranslation: () => fixture.translation }))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => fixture.navigate, useLocation: () => fixture.location, useRouter: () => fixture.router }))
vi.mock("@/hooks/useInstances", () => ({ useInstances: () => fixture.instances }))
vi.mock("@/contexts/LayoutRouteContext", () => ({ useLayoutRoute: () => fixture.layoutRoute }))
vi.mock("@/lib/incognito", () => ({ useIncognitoMode: () => fixture.incognito }))
vi.mock("@/lib/router-search", () => ({ navigateWithSearch: fixture.navigateWithSearch }))
vi.mock("@/hooks/useProblemReportsAvailable", () => ({ useProblemReportsAvailable: () => fixture.problemReportsAvailable }))
vi.mock("./useThemeEntry", () => ({ useThemeEntry: () => ({ id: "action.theme", label: "Theme", icon: Circle }) }))

function storeShortcuts(values: Record<string, { added: string[] }>) {
  const stored = Object.fromEntries(Object.entries(values).map(([id, value]) => [shortcutSettingKey(id), JSON.stringify({ ...value, removed: [] })]))
  for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value)
  seedAndMarkReady(stored)
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  _resetClientSettingsForTests()
  resetEffectiveShortcutsForTests()
  closeProblemReport()
  vi.clearAllMocks()
  fixture.location = { pathname: "/instances/1", search: { q: "amber" } }
  fixture.problemReportsAvailable = true
})

function runEntry(id: string) {
  const groups = renderHook(() => useDestinations(() => {})).result.current
  findEntry(groups, id)?.run?.()
}

describe("useDestinations", () => {
  it("keeps the search of the open list when Add torrent of that instance opens the dialog", () => {
    runEntry("instance.1.add")

    expect(fixture.navigateWithSearch).toHaveBeenCalledWith(expect.objectContaining({ search: { q: "amber", modal: "add-torrent" } }))
    expect(fixture.navigate).not.toHaveBeenCalled()
  })

  it("opens Add torrent of another instance on that instance, without the search of the open list", () => {
    runEntry("instance.2.add")

    expect(fixture.navigate).toHaveBeenCalledWith({ to: "/instances/$instanceId", params: { instanceId: "2" }, search: { modal: "add-torrent" } })
  })

  it("preloads the route of a page row so the page can start loading before the pick", () => {
    const groups = renderHook(() => useDestinations(() => {})).result.current
    findEntry(groups, "page.transfers")?.preload?.()

    expect(fixture.router.preloadRoute).toHaveBeenCalledWith({ to: "/transfers", search: {} })
  })

  it.each([
    ["instance.2", { to: "/instances/$instanceId", params: { instanceId: "2" } }],
    ["instance.unified", { to: "/instances" }],
  ])("preloads the torrent list of the %s row before the pick", (id, route) => {
    const groups = renderHook(() => useDestinations(() => {})).result.current
    findEntry(groups, id)?.preload?.()

    expect(fixture.router.preloadRoute).toHaveBeenCalledWith(route)
  })

  it("opens a section of Automations", () => {
    runEntry("automations.orphan-scan")

    expect(fixture.navigate).toHaveBeenCalledWith({ to: "/automations", search: { tab: "orphan-scan" } })
  })

  it("opens Report a problem from the menu starting point and closes the palette", () => {
    const close = vi.fn()
    const groups = renderHook(() => useDestinations(close)).result.current
    findEntry(groups, "action.report-problem")?.run?.()

    expect(close).toHaveBeenCalled()
    expect(readProblemReportOpenState()).toEqual({ open: true, subject: { startedFrom: "menu" }, view: "compose" })
  })

  it("leaves Report a problem out while problem reports are not available", () => {
    fixture.problemReportsAvailable = false

    const groups = renderHook(() => useDestinations(() => {})).result.current

    expect(findEntry(groups, "action.report-problem")).toBeUndefined()
  })

  it("lists the MCP section of Settings", () => {
    runEntry("settings.mcp")

    expect(fixture.navigate).toHaveBeenCalledWith({ to: "/settings", search: { tab: "mcp" } })
  })

  it("offers both sections of Transfers and opens each on its tab", () => {
    const close = vi.fn()
    const groups = renderHook(() => useDestinations(close)).result.current
    const transfersPage = findEntry(groups, "page.transfers")
    const sections = transfersPage?.sections?.flatMap(group => group.entries) ?? []

    expect(sections.map(entry => ({ id: entry.id, label: entry.label, trail: entry.trail, current: entry.current }))).toEqual([
      { id: "transfers.transfers", label: "transfers:tabs.transfers", trail: "common:nav.transfers", current: false },
      { id: "transfers.shares", label: "transfers:tabs.shares", trail: "common:nav.transfers", current: false },
    ])

    sections[0].run?.()
    expect(close).toHaveBeenCalledTimes(1)
    expect(fixture.navigate).toHaveBeenLastCalledWith({ to: "/transfers", search: { tab: "transfers" } })

    sections[1].run?.()
    expect(close).toHaveBeenCalledTimes(2)
    expect(fixture.navigate).toHaveBeenLastCalledWith({ to: "/transfers", search: { tab: "shares" } })
  })

  it("marks the open Transfers section as current, defaulting to Transfers with no tab", () => {
    fixture.location = { pathname: "/transfers", search: {} }
    const defaultGroups = renderHook(() => useDestinations(() => {})).result.current
    expect(findEntry(defaultGroups, "transfers.transfers")?.current).toBe(true)
    expect(findEntry(defaultGroups, "transfers.shares")?.current).toBe(false)

    cleanup()
    fixture.location = { pathname: "/transfers", search: { tab: "shares" } }
    const sharesGroups = renderHook(() => useDestinations(() => {})).result.current
    expect(findEntry(sharesGroups, "transfers.transfers")?.current).toBe(false)
    expect(findEntry(sharesGroups, "transfers.shares")?.current).toBe(true)
  })

  it("finds Shares in top-level search without duplicating the Transfers page row", () => {
    const groups = renderHook(() => useDestinations(() => {})).result.current

    expect(searchEntries(groups, "shares").map(entry => entry.id)).toContain("transfers.shares")
    expect(searchEntries(groups, "transfers").map(entry => entry.id)).not.toContain("transfers.transfers")
  })

  it("hints the first active Shortcut of the Open Command on a page row, and no key on a page without one", () => {
    storeShortcuts({ "nav.dashboard": { added: ["g"] }, "nav.statistics": { added: ["g", "s"] } })

    const groups = renderHook(() => useDestinations(() => {})).result.current

    expect(findEntry(groups, "page.dashboard")?.keyHint).toBe("G")
    expect(findEntry(groups, "page.statistics")?.keyHint).toBe("S")
    expect(findEntry(groups, "page.search")?.keyHint).toBeUndefined()
  })

  it("keeps Ctrl/Cmd+1 on an instance row and gives it no hint", () => {
    storeShortcuts({ "instance.1": { added: ["i"] }, "instance.unified": { added: ["u"] } })

    const groups = renderHook(() => useDestinations(() => {})).result.current

    const instanceRows = ["instance.1", "instance.unified"].map(id => findEntry(groups, id))
    expect(instanceRows.map(row => [row?.shortcut, row?.keyHint])).toEqual([["1", undefined], ["0", undefined]])
  })

  it("shows a changed Shortcut on the page row at once", () => {
    storeShortcuts({ "nav.dashboard": { added: ["g"] } })
    const { result } = renderHook(() => useDestinations(() => {}))

    act(() => writeStoredCommandShortcuts("nav.dashboard", { added: ["h"], removed: [] }))

    expect(findEntry(result.current, "page.dashboard")?.keyHint).toBe("H")
  })
})
