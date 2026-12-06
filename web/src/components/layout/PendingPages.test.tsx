/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { createMemoryHistory, createRootRoute, createRoute, createRouter, lazyRouteComponent, Outlet, RouterProvider } from "@tanstack/react-router"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { MOBILE_QUERY } from "@/hooks/useMediaQuery"
import "@/i18n"
import { PageHeaderSlotProvider } from "./PageHeaderSlotProvider"
import { SettingsPending } from "./PendingPages"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function stubPhone(phone: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: phone && query === MOBILE_QUERY, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
}

function renderSettings(path: string) {
  const rootRoute = createRootRoute({ staticData: { title: null }, component: () => <main><Outlet /></main> })
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings",
    staticData: { title: { titleKey: "nav.settings", titleNs: "common" } },
    validateSearch: (search: Record<string, unknown>) => typeof search.tab === "string" ? { tab: search.tab } : {},
    component: lazyRouteComponent(() => new Promise<{ default: () => null }>(() => {})),
    pendingComponent: SettingsPending,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([settingsRoute]),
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
  renderSettings(path)

  await screen.findByRole("status")
  expect(screen.queryByRole("button", { name: "Settings" }) !== null).toBe(back)
  expect(screen.queryByRole("heading", { name: "Settings" }) !== null).toBe(title)
  expect(screen.queryByText(DESCRIPTION) !== null).toBe(description)
})
