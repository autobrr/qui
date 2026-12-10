/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { useEffect } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

const layoutState = vi.hoisted(() => ({
  isMobile: true,
  belowLg: true,
  spreadsheetDisguise: false,
  pathname: "/instances/1",
  search: {} as Record<string, unknown>,
}))

vi.mock("@tanstack/react-router", () => ({
  Outlet: () => <div data-testid="outlet" />,
  useLocation: ({ select }: { select?: (location: { pathname: string; search: Record<string, unknown> }) => unknown } = {}) => {
    const location = { pathname: layoutState.pathname, search: layoutState.search }
    return select ? select(location) : location
  },
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock("@/hooks/useMediaQuery", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/useMediaQuery")>(),
  useIsMobile: () => layoutState.isMobile,
  useMediaQuery: () => layoutState.belowLg,
}))

vi.mock("@/lib/spreadsheet-disguise", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/spreadsheet-disguise")>(),
  useSpreadsheetDisguise: () => layoutState.spreadsheetDisguise,
}))

vi.mock("@/hooks/usePersistedSidebarState", () => ({
  usePersistedSidebarHidden: () => [false, vi.fn()] as const,
  usePersistedSidebarIconOnly: () => [false, vi.fn()] as const,
}))

vi.mock("@/hooks/useCustomThemes", () => ({ useCustomThemes: () => {} }))
vi.mock("@/components/layout/Header", () => ({ Header: () => <div data-testid="desktop-header" /> }))
vi.mock("@/components/layout/Sidebar", () => ({ Sidebar: () => <div data-testid="desktop-sidebar" /> }))
vi.mock("@/components/layout/MobileFooterNav", () => ({ MobileFooterNav: () => <div data-testid="mobile-footer" /> }))
vi.mock("@/components/layout/PageVersionBar", () => ({ PageVersionBar: () => null }))
vi.mock("@/components/layout/RouteProgress", () => ({ RouteProgress: () => null }))
vi.mock("@/components/layout/AppShellShortcuts", () => ({ AppShellShortcuts: () => null }))
vi.mock("@/components/command-palette/CommandPalette", () => ({ CommandPalette: () => null }))
vi.mock("@/components/transfers/TransferBatchToasts", () => ({ TransferBatchToasts: () => null }))
vi.mock("@/components/konami/KonamiEasterEgg", () => ({ KonamiEasterEgg: () => null }))
vi.mock("@/components/problem-reports/LazyProblemReportDialogRoot", () => ({ LazyProblemReportDialogRoot: () => null }))
vi.mock("@/components/support/LazySupportDialogRoot", () => ({ LazySupportDialogRoot: () => null }))
vi.mock("@/components/support/SupportReminder", () => ({ ReminderBar: () => null }))
vi.mock("@/components/torrents/bulk-actions/BulkActionProvider", () => ({ BulkActionProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock("@/components/database/DatabaseShrinkProvider", () => ({ DatabaseShrinkProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }))

import { useLayoutRoute } from "@/contexts/LayoutRouteContext"
import { AppLayout } from "@/layouts/AppLayout"

function RouteMarker({ instanceId }: { instanceId: number | null }) {
  const { setLayoutRouteState } = useLayoutRoute()
  useEffect(() => {
    setLayoutRouteState({ instanceId, showInstanceControls: instanceId !== null })
  }, [instanceId, setLayoutRouteState])
  return null
}

afterEach(() => {
  cleanup()
  layoutState.isMobile = true
  layoutState.belowLg = true
  layoutState.spreadsheetDisguise = false
  layoutState.pathname = "/instances/1"
  layoutState.search = {}
})

describe("AppLayout on a desktop", () => {
  it("shows the header and the sidebar in the first render", () => {
    layoutState.isMobile = false
    layoutState.belowLg = false
    layoutState.pathname = "/dashboard"

    render(
      <AppLayout>
        <RouteMarker instanceId={null} />
      </AppLayout>
    )

    expect(screen.getByTestId("desktop-header")).toBeTruthy()
    expect(screen.getByTestId("desktop-sidebar")).toBeTruthy()
  })
})

describe("AppLayout header mounting on phones", () => {
  it("mounts Header on a phone when an instance route requests modal=connection", async () => {
    layoutState.isMobile = true
    layoutState.spreadsheetDisguise = false
    layoutState.search = { modal: "connection" }

    render(
      <AppLayout>
        <RouteMarker instanceId={1} />
      </AppLayout>
    )

    await waitFor(() => {
      expect(screen.getByTestId("desktop-header")).toBeTruthy()
    })
  })

  it("omits Header on a phone on normal instance routes without modal=connection", () => {
    layoutState.isMobile = true
    layoutState.spreadsheetDisguise = false
    layoutState.search = {}

    render(
      <AppLayout>
        <RouteMarker instanceId={1} />
      </AppLayout>
    )

    expect(screen.queryByTestId("desktop-header")).toBeNull()
  })
})
