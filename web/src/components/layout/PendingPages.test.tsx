/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRoute, createRouter, lazyRouteComponent, Outlet, RouterProvider, type RouteComponent } from "@tanstack/react-router"
import { cleanup, render, screen } from "@testing-library/react"
import { delay, HttpResponse, http } from "msw"
import { afterEach, expect, it, vi } from "vitest"

import { ShareSettingsForm } from "@/components/shares/ShareSettingsForm"
import { SharesTab } from "@/components/shares/SharesTab"
import { TransfersTab } from "@/components/transfers/TransfersTab"
import { TooltipProvider } from "@/components/ui/tooltip"
import { MOBILE_QUERY } from "@/hooks/useMediaQuery"
import "@/i18n"
import { server } from "@/test/msw/server"
import { trackShellSkeleton } from "./loading-handoff"
import { useSetPageHeaderSlot } from "./page-header-slot"
import { PageHeaderSlotProvider } from "./PageHeaderSlotProvider"
import { BackupsPending, SettingsPending, TransfersPending } from "./PendingPages"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function stubPhone(phone: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: phone && query === MOBILE_QUERY, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
}

function renderLoadingPage(path: string, pendingComponent: RouteComponent = SettingsPending) {
  const rootRoute = createRootRoute({ staticData: { title: null }, component: () => <main><Outlet /></main> })
  const pageRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: path.split("?")[0],
    staticData: { title: { titleKey: "nav.settings", titleNs: "common" } },
    validateSearch: (search: Record<string, unknown>) => typeof search.tab === "string" ? { tab: search.tab } : {},
    component: lazyRouteComponent(() => new Promise<{ default: () => null }>(() => {})),
    pendingComponent,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([pageRoute]),
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultPendingMs: 0,
    defaultPendingMinMs: 0,
  })
  render(<TooltipProvider><PageHeaderSlotProvider><RouterProvider router={router} /></PageHeaderSlotProvider></TooltipProvider>)
}

const DESCRIPTION = "Manage your application preferences and security"

it.each([
  { name: "a tab on a phone", phone: true, path: "/settings?tab=shares", back: true, title: false, description: false },
  { name: "the menu on a phone", phone: true, path: "/settings", back: false, title: true, description: true },
  { name: "a tab that Settings does not have, on a phone", phone: true, path: "/settings?tab=nothing", back: false, title: true, description: true },
  { name: "a tab on a wide screen", phone: false, path: "/settings?tab=shares", back: false, title: true, description: true },
])("shows the header that Settings shows for $name while the page loads", async ({ phone, path, back, title, description }) => {
  stubPhone(phone)
  renderLoadingPage(path)

  await screen.findByRole("status")
  expect(screen.queryByRole("button", { name: "Settings" }) !== null).toBe(back)
  expect(screen.queryByRole("heading", { name: "Settings" }) !== null).toBe(title)
  expect(screen.queryByText(DESCRIPTION) !== null).toBe(description)
})

const cardBody = () => document.querySelector("[data-slot=card-content]")?.innerHTML

it.each([
  { name: "the list of Transfers", path: "/transfers", pending: TransfersPending, Tab: TransfersTab, request: "*/api/transfers" },
  { name: "the list of Shares", path: "/transfers?tab=shares", pending: TransfersPending, Tab: SharesTab, request: "*/api/shares" },
  { name: "the Share settings", path: "/settings?tab=shares", pending: SettingsPending, Tab: ShareSettingsForm, request: "*/api/shares/settings" },
])("keeps the placeholder of the loading page while $name loads", async ({ path, pending, Tab, request }) => {
  stubPhone(false)
  server.use(
    http.get("*/api/instances", () => HttpResponse.json([])),
    http.get(request, async () => {
      await delay("infinite")
      return HttpResponse.json(null)
    })
  )
  renderLoadingPage(path, pending)
  await screen.findByRole("status")
  const loadingPage = cardBody()
  cleanup()

  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider><Tab /></TooltipProvider></QueryClientProvider>)

  expect(loadingPage).toContain("data-slot=\"skeleton\"")
  expect(cardBody()).toBe(loadingPage)
})

function HeaderSlot() {
  return <header ref={useSetPageHeaderSlot()} />
}

it("gives a placeholder in the header the age of the placeholders in the page", async () => {
  stubPhone(false)
  const now = vi.spyOn(performance, "now").mockReturnValue(1000)
  trackShellSkeleton(document.body)
  now.mockReturnValue(1400)
  const rootRoute = createRootRoute({ staticData: { title: null }, component: () => <><HeaderSlot /><main><Outlet /></main></> })
  const backupsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/backups",
    staticData: { title: { titleKey: "nav.backups", titleNs: "common" } },
    component: lazyRouteComponent(() => new Promise<{ default: () => null }>(() => {})),
    pendingComponent: BackupsPending,
  })
  const router = createRouter({ routeTree: rootRoute.addChildren([backupsRoute]), history: createMemoryHistory({ initialEntries: ["/backups"] }), defaultPendingMs: 0, defaultPendingMinMs: 0 })
  render(<TooltipProvider><PageHeaderSlotProvider><RouterProvider router={router} /></PageHeaderSlotProvider></TooltipProvider>)

  await screen.findByRole("status")
  const age = (area: HTMLElement) => area.querySelector("[data-slot=skeleton]")?.closest<HTMLElement>("[style]")?.style.getPropertyValue("--loading-age")
  expect(age(screen.getByRole("banner"))).toBe("400ms")
  expect(age(screen.getByRole("main"))).toBe("400ms")
})
