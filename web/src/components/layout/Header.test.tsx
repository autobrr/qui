/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { Header } from "@/components/layout/Header"
import { Page } from "@/components/layout/Page"
import { PageHeaderSlotProvider } from "@/components/layout/PageHeaderSlotProvider"
import { TooltipProvider } from "@/components/ui/tooltip"
import { LayoutRouteProvider, useLayoutRoute } from "@/contexts/LayoutRouteContext"
import { SyncStreamProvider } from "@/contexts/SyncStreamContext"
import { TorrentSelectionProvider } from "@/contexts/TorrentSelectionContext"
import "@/i18n"
import { _resetClientSettingsForTests, readRaw, seedAndMarkReady } from "@/lib/client-settings"
import { server } from "@/test/msw/server"
import { stubPhone } from "@/test/stubPhone"

const running = { tag_name: "v1.38.0", html_url: "https://example.invalid/releases/v1.38.0", published_at: "2026-12-01T10:00:00Z", body: "Running notes" }

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

beforeEach(() => {
  server.use(
    http.get("*/api/system-notices", () => HttpResponse.json([])),
    http.get("*/api/version/whats-new", () => HttpResponse.json({ ...running, prompt: true })),
    http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "Main", host: "http://main.test", isActive: true, connected: true }])),
    http.get("*/api/instances/:id/capabilities", () => HttpResponse.json({ supportsTorrentCreation: true })),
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
      <button type="button" onClick={() => resetLayoutRouteState()}>to-page</button>
    </div>
  )
}

it("docks a page header and places the incognito toggle after search, then clears both on an instance route", async () => {
  stubPhone("desktop")
  _resetClientSettingsForTests()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const rootRoute = createRootRoute({
    staticData: { title: null },
    component: () => (
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <SyncStreamProvider>
            <LayoutRouteProvider>
              <PageHeaderSlotProvider>
                <TorrentSelectionProvider>
                  <Header />
                  <main>
                    <RouteSwitchControls />
                    <Page title="Settings" description="Manage preferences">
                      <p>Body</p>
                    </Page>
                  </main>
                </TorrentSelectionProvider>
              </PageHeaderSlotProvider>
            </LayoutRouteProvider>
          </SyncStreamProvider>
        </TooltipProvider>
      </QueryClientProvider>
    ),
  })
  const router = createRouter({ routeTree: rootRoute, history: createMemoryHistory({ initialEntries: ["/"] }) })

  render(<RouterProvider router={router} />)

  const banner = await screen.findByRole("banner")
  expect(within(banner).getByRole("heading", { level: 1, name: "Settings" })).toBeTruthy()
  expect(within(banner).getByText("Manage preferences")).toBeTruthy()

  const searchTrigger = within(banner).getByRole("button", { name: /Search pages/i })
  const incognitoButton = within(banner).getByRole("button", { name: "Turn on incognito mode" })
  expect(searchTrigger.compareDocumentPosition(incognitoButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(incognitoButton.hasAttribute("disabled")).toBe(true)

  act(() => seedAndMarkReady({}))
  fireEvent.click(incognitoButton)
  expect(readRaw("qui-incognito-mode")).toBe("true")
  expect(within(banner).getByRole("button", { name: "Turn off incognito mode" }).getAttribute("aria-pressed")).toBe("true")

  fireEvent.click(screen.getByRole("button", { name: "to-instance" }))
  expect(within(banner).queryByRole("heading", { name: "Settings" })).toBeNull()
  expect(within(banner).queryByRole("button", { name: /incognito mode/i })).toBeNull()
  expect(within(banner).queryByRole("button", { name: /Search pages/i })).toBeNull()
})
