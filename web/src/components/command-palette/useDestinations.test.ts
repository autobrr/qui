/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cleanup, renderHook } from "@testing-library/react"
import { Circle } from "lucide-react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { closeProblemReport, readProblemReportOpenState } from "@/components/problem-reports/open"
import { findEntry } from "./palette"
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

afterEach(() => {
  cleanup()
  closeProblemReport()
  vi.clearAllMocks()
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
    ["instance.2.open", { to: "/instances/$instanceId", params: { instanceId: "2" } }],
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
})
