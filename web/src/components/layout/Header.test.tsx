/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRoute, createRouter, lazyRouteComponent, Outlet, RouterProvider } from "@tanstack/react-router"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { useState, type ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { Header } from "@/components/layout/Header"
import { Page } from "@/components/layout/Page"
import { PageHeaderSlotProvider } from "@/components/layout/PageHeaderSlotProvider"
import { InstancePending } from "@/components/layout/PendingPages"
import { TooltipProvider } from "@/components/ui/tooltip"
import { LayoutRouteProvider, useLayoutRoute } from "@/contexts/LayoutRouteContext"
import { SyncStreamProvider } from "@/contexts/SyncStreamContext"
import { TorrentSelectionProvider } from "@/contexts/TorrentSelectionContext"
import "@/i18n"
import { clearBootCache, saveCachedInstances } from "@/lib/boot-cache"
import { setSignedInHint } from "@/lib/boot-prefetch"
import { _resetClientSettingsForTests, FILTER_SIDEBAR_COLLAPSED_KEY, readRaw, seedAndMarkReady, writeClientSetting } from "@/lib/client-settings"
import { _resetFilterSidebarFlyoutForTests, registerHiddenFilterFlyoutHandler, setHiddenFilterFlyoutOpen } from "@/lib/filter-sidebar"
import { server } from "@/test/msw/server"
import { stubPhone } from "@/test/stubPhone"
import type { InstanceResponse } from "@/types"

vi.mock("@/components/torrents/AddTorrentDialog", () => ({
  AddTorrentDialog: ({ instanceId }: { instanceId: number }) => <div role="dialog" aria-label={`Add torrent to ${instanceId}`} />,
}))

const running = { tag_name: "v1.38.0", html_url: "https://example.invalid/releases/v1.38.0", published_at: "2026-12-01T10:00:00Z", body: "Running notes" }

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
  clearBootCache()
  setSignedInHint(false)
  _resetFilterSidebarFlyoutForTests()
})

beforeEach(() => {
  server.use(
    http.get("*/api/system-notices", () => HttpResponse.json([])),
    http.get("*/api/version/whats-new", () => HttpResponse.json({ ...running, prompt: true })),
    http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "Main", host: "http://main.test", isActive: true, connected: true }])),
    http.get("*/api/instances/:id/capabilities", () => HttpResponse.json({ supportsTorrentCreation: false })),
    http.get("*/api/license/licensed", () => HttpResponse.json({ hasPremiumAccess: false })),
    http.get("*/api/themes", () => HttpResponse.json([])),
    http.get("*/api/themes/custom", () => HttpResponse.json([]))
  )
})

function RouteSwitchControls() {
  const { setLayoutRouteState, resetLayoutRouteState } = useLayoutRoute()
  return (
    <div>
      <button type="button" onClick={() => setLayoutRouteState({ showInstanceControls: true, instanceId: 1 })}>to-instance</button>
      <button type="button" onClick={() => setLayoutRouteState({ showInstanceControls: true, instanceId: 0 })}>to-all-instances</button>
      <button type="button" onClick={() => resetLayoutRouteState()}>to-page</button>
    </div>
  )
}

function Shell({ children }: { children: ReactNode }) {
  const [client] = useState(() => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    queryClient.setQueryData(["instance-capabilities", 1], { supportsTorrentCreation: false })
    return queryClient
  })
  return (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <SyncStreamProvider>
          <LayoutRouteProvider>
            <PageHeaderSlotProvider>
              <TorrentSelectionProvider>
                <Header />
                <main>{children}</main>
              </TorrentSelectionProvider>
            </PageHeaderSlotProvider>
          </LayoutRouteProvider>
        </SyncStreamProvider>
      </TooltipProvider>
    </QueryClientProvider>
  )
}

function renderHeader(utilityControls?: ReactNode) {
  stubPhone("desktop")
  _resetClientSettingsForTests()
  const rootRoute = createRootRoute({
    staticData: { title: null },
    component: () => (
      <Shell>
        <RouteSwitchControls />
        <Page title="Settings" description="Manage preferences" utilityControls={utilityControls}>
          <p>Body</p>
        </Page>
      </Shell>
    ),
  })
  const router = createRouter({ routeTree: rootRoute, history: createMemoryHistory({ initialEntries: ["/"] }) })

  render(<RouterProvider router={router} />)
}

function renderLoadingInstancePage(path: string) {
  stubPhone("desktop")
  _resetClientSettingsForTests()
  const rootRoute = createRootRoute({ staticData: { title: null }, component: () => <Shell><Outlet /></Shell> })
  const loading = { staticData: { title: null }, component: lazyRouteComponent(() => new Promise<{ default: () => null }>(() => {})), pendingComponent: InstancePending }
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: "/instances", ...loading }),
    createRoute({ getParentRoute: () => rootRoute, path: "/instances/$instanceId", ...loading }),
  ])
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }), defaultPendingMs: 0, defaultPendingMinMs: 0 })

  render(<RouterProvider router={router} />)
}

it("docks a page header and places the incognito toggle after search, then clears both on an instance route", async () => {
  renderHeader(<button type="button">Edit layout</button>)

  const banner = await screen.findByRole("banner")
  expect(within(banner).getByRole("heading", { level: 1, name: "Settings" })).toBeTruthy()
  expect(within(banner).getByText("Manage preferences")).toBeTruthy()

  const searchTrigger = within(banner).getByRole("button", { name: /Search pages/i })
  const editLayoutButton = within(banner).getByRole("button", { name: "Edit layout" })
  const incognitoButton = within(banner).getByRole("button", { name: "Turn on incognito mode" })
  expect(searchTrigger.compareDocumentPosition(editLayoutButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(editLayoutButton.compareDocumentPosition(incognitoButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(incognitoButton.hasAttribute("disabled")).toBe(false)
  fireEvent.click(incognitoButton)
  expect(readRaw("qui-incognito-mode")).toBeNull()

  act(() => seedAndMarkReady({}))
  fireEvent.click(incognitoButton)
  expect(readRaw("qui-incognito-mode")).toBe("true")
  expect(within(banner).getByRole("button", { name: "Turn off incognito mode" }).getAttribute("aria-pressed")).toBe("true")

  fireEvent.click(screen.getByRole("button", { name: "to-instance" }))
  expect(within(banner).queryByRole("heading", { name: "Settings" })).toBeNull()
  expect(within(banner).queryByRole("button", { name: "Edit layout" })).toBeNull()
  expect(within(banner).queryByRole("button", { name: /incognito mode/i })).toBeNull()
  expect(within(banner).queryByRole("button", { name: /Search pages/i })).toBeNull()
})

it("opens the add torrent dialog in the same render as the pick of an instance", async () => {
  renderHeader()
  const banner = await screen.findByRole("banner")
  fireEvent.click(screen.getByRole("button", { name: "to-all-instances" }))

  fireEvent.keyDown(await within(banner).findByRole("button", { name: "Add torrent" }), { key: "Enter" })
  const instance = await screen.findByRole("menuitem", { name: "Main" })
  await vi.dynamicImportSettled()
  fireEvent.click(instance)

  expect(screen.getByRole("dialog", { name: "Add torrent to 1", hidden: true })).toBeTruthy()
})

const saved = [
  { id: 1, name: "Main", isActive: true, connected: true },
  { id: 2, name: "Spare", isActive: false, connected: true },
] as InstanceResponse[]

it.each([
  { name: "an enabled instance", path: "/instances/1", toolbar: true },
  { name: "all instances", path: "/instances", toolbar: true },
  { name: "a disabled instance", path: "/instances/2", toolbar: false },
])("shows the toolbar and the search box of the torrent list while the page of $name loads", async ({ path, toolbar }) => {
  setSignedInHint(true)
  saveCachedInstances(saved)
  renderLoadingInstancePage(path)

  const banner = await screen.findByRole("banner")
  await screen.findByRole("status")
  expect(within(banner).queryByRole("button", { name: "Add torrent" }) !== null).toBe(toolbar)
  expect(within(banner).queryByRole("button", { name: "Create torrent" }) !== null).toBe(toolbar)
  expect(within(banner).queryByRole("button", { name: "Torrent creation tasks" }) !== null).toBe(toolbar)
  expect(within(banner).queryByPlaceholderText("Search name, category, tag…") !== null).toBe(toolbar)
  expect(within(banner).queryByRole("button", { name: /Search pages/i }) === null).toBe(toolbar)
})

it("shows the top-bar filter button only when hidden, with active filter count and flyout toggle", async () => {
  renderHeader()
  const banner = await screen.findByRole("banner")
  fireEvent.click(screen.getByRole("button", { name: "to-instance" }))

  expect(within(banner).queryByRole("button", { name: /Show filters|Hide filters/i })).toBeNull()

  act(() => {
    writeClientSetting(FILTER_SIDEBAR_COLLAPSED_KEY, true)
    writeClientSetting("qui-filters-1", {
      status: ["downloading"],
      excludeStatus: [],
      categories: ["movies"],
      excludeCategories: [],
      tags: [],
      excludeTags: [],
      trackers: [],
      excludeTrackers: [],
    })
  })

  const filterButton = await within(banner).findByRole("button", { name: "Show filters (2 active)" })
  expect(filterButton.getAttribute("aria-expanded")).toBe("false")

  const toggle = vi.fn(() => setHiddenFilterFlyoutOpen(true))
  const unregister = registerHiddenFilterFlyoutHandler(toggle)
  fireEvent.click(filterButton)
  expect(toggle).toHaveBeenCalledWith(filterButton)
  expect(filterButton.getAttribute("aria-expanded")).toBe("true")
  unregister()
})
