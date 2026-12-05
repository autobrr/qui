/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { Header, OpenSidebarButton } from "@/components/layout/Header"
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
import type { LatestRelease } from "@/types"

const running = { tag_name: "v1.38.0", html_url: "https://example.invalid/releases/v1.38.0", published_at: "2026-12-01T10:00:00Z", body: "Running notes" }
const newer = { tag_name: "v1.39.0", html_url: "https://example.invalid/releases/v1.39.0", published_at: "2026-12-02T10:00:00Z", body: "Newer notes" }

let prompt: boolean

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

beforeEach(() => {
  prompt = true
  server.use(
    http.get("*/api/system-notices", () => HttpResponse.json([])),
    http.get("*/api/version/whats-new", () => HttpResponse.json({ ...running, prompt })),
    http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "Main", host: "http://main.test", isActive: true, connected: true }])),
    http.get("*/api/instances/:id/capabilities", () => HttpResponse.json({ supportsTorrentCreation: true })),
    http.get("*/api/license/licensed", () => HttpResponse.json({ hasPremiumAccess: false })),
    http.get("*/api/themes", () => HttpResponse.json([])),
    http.get("*/api/themes/custom", () => HttpResponse.json([]))
  )
})

function renderButton(update: LatestRelease | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(["latest-version"], update)
  client.setQueryData(["whats-new"], { ...running, prompt })
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <OpenSidebarButton open={false} />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

function infoMark(button: HTMLElement) {
  return button.querySelector("span.bg-info")
}

it("marks the sidebar button and names What's new in its tooltip while the prompt waits", async () => {
  renderButton(null)

  const button = await screen.findByRole("button", { name: "Show sidebar, What's new" })
  expect(infoMark(button)).toBeTruthy()

  fireEvent.pointerEnter(button, { pointerType: "mouse" })
  fireEvent.pointerMove(button, { pointerType: "mouse" })
  await waitFor(() => expect(screen.getByRole("tooltip").textContent).toBe("Show sidebarWhat's new"))
})

it("leaves the sidebar button unmarked once the prompt was dismissed", async () => {
  prompt = false
  renderButton(null)

  const button = screen.getByRole("button", { name: "Show sidebar" })
  expect(infoMark(button)).toBeNull()
})

it("marks the update in place of What's new when an update is available", async () => {
  renderButton(newer)

  const button = await screen.findByRole("button", { name: "Show sidebar, Update Available" })
  expect(infoMark(button)).toBeNull()
  expect(button.querySelector("span.bg-success")).toBeTruthy()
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
