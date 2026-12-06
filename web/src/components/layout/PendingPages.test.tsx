/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRoute, createRouter, lazyRouteComponent, Outlet, RouterProvider, type RouteComponent } from "@tanstack/react-router"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, expect, it, vi } from "vitest"

import { ShareSettingsForm } from "@/components/shares/ShareSettingsForm"
import { SharesTab } from "@/components/shares/SharesTab"
import { TransfersTab } from "@/components/transfers/TransfersTab"
import { TooltipProvider } from "@/components/ui/tooltip"
import { MOBILE_QUERY } from "@/hooks/useMediaQuery"
import "@/i18n"
import { trackShellSkeleton } from "@/lib/loading-handoff"
import type { ShareSettings } from "@/lib/shares-api"
import { loadingClock } from "@/test/loadingClock"
import { server } from "@/test/msw/server"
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

function gate<T>() {
  let open: (value: T) => void = () => {}
  const promise = new Promise<T>((resolve) => {
    open = resolve
  })
  return { promise, open }
}

const neverLoads = new Promise<{ default: RouteComponent }>(() => {})

function renderLoadingPage(path: string, pendingComponent: RouteComponent = SettingsPending, page = neverLoads) {
  const rootRoute = createRootRoute({ staticData: { title: null }, component: () => <main><Outlet /></main> })
  const pageRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: path.split("?")[0],
    staticData: { title: { titleKey: "nav.settings", titleNs: "common" } },
    validateSearch: (search: Record<string, unknown>) => typeof search.tab === "string" ? { tab: search.tab } : {},
    component: lazyRouteComponent(() => page),
    pendingComponent,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([pageRoute]),
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultPendingMs: 0,
    defaultPendingMinMs: 0,
  })
  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider><PageHeaderSlotProvider><RouterProvider router={router} /></PageHeaderSlotProvider></TooltipProvider></QueryClientProvider>)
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

const cardBars = () => [...document.querySelectorAll<HTMLElement>("[data-slot=card-content] [data-slot=skeleton]")]
const placeholders = () => cardBars().length
const waits = () => [...new Set(cardBars().map((bar) => bar.style.getPropertyValue("--loading-age")))]

function cardBody() {
  const card = document.querySelector("[data-slot=card-content]")?.cloneNode(true) as HTMLElement | undefined
  card?.querySelectorAll<HTMLElement>("[style]").forEach((part) => {
    part.style.removeProperty("--loading-age")
    if (part.getAttribute("style") === "") part.removeAttribute("style")
  })
  return card?.innerHTML
}

const noTransfers = { rows: [], counts: { active: 0, waiting: 0, finished: 0, failed: 0 } }
const shareSettings: ShareSettings = {
  port: 0,
  publicAddress: "",
  trustedProxies: [],
  trackerUrl: "",
  maxActive: 10,
  peersPerShare: 20,
  defaults: { days: 7, endAtFirstDownload: true, firstDownloaderOnly: true },
  trackerInUse: "",
}

it.each([
  { name: "the list of Transfers", path: "/transfers", pending: TransfersPending, Tab: TransfersTab, request: "*/api/transfers", answer: noTransfers, landed: "No Transfer yet" },
  { name: "the list of Shares", path: "/transfers?tab=shares", pending: TransfersPending, Tab: SharesTab, request: "*/api/shares", answer: [], landed: "No Shares yet." },
  { name: "the Share settings", path: "/settings?tab=shares", pending: SettingsPending, Tab: ShareSettingsForm, request: "*/api/shares/settings", answer: shareSettings, landed: "Share tracker" },
])("keeps the placeholder of the loading page, and its wait, until $name is in", async ({ path, pending, Tab, request, answer, landed }) => {
  stubPhone(false)
  vi.stubGlobal("scrollTo", () => {})
  const clock = loadingClock()
  const code = gate<{ default: RouteComponent }>()
  const data = gate<null>()
  server.use(
    http.get("*/api/instances", () => HttpResponse.json([])),
    http.get(request, async () => {
      await data.promise
      return HttpResponse.json(answer)
    })
  )
  renderLoadingPage(path, pending, code.promise)
  await screen.findByRole("status")
  const loadingPage = cardBody()
  expect(placeholders()).toBeGreaterThan(0)

  clock.after(700)
  code.open({ default: Tab })
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull())
  expect(cardBody()).toBe(loadingPage)
  expect(waits()).toEqual(["700ms"])
  expect(screen.queryByText(landed)).toBeNull()

  data.open(null)
  await screen.findByText(landed)
  expect(placeholders()).toBe(0)
})

function HeaderSlot() {
  return <header ref={useSetPageHeaderSlot()} />
}

it("gives a placeholder in the header the age of the placeholders in the page", async () => {
  stubPhone(false)
  const clock = loadingClock()
  const hideShellSkeleton = trackShellSkeleton(document.body)
  clock.after(400)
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
  hideShellSkeleton?.()
})
