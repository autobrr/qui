/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createBrowserHistory, createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider, useNavigate, useSearch, type RouterHistory } from "@tanstack/react-router"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const form = vi.hoisted(() => ({ dirty: true }))
const i18n = vi.hoisted(() => ({ t: (key: string) => key }))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => i18n,
}))
vi.mock("@/contexts/SyncStreamContext", () => ({ useActivityStream: () => undefined }))
vi.mock("@/lib/api", () => ({
  api: {
    getCrossSeedSettings: () => Promise.resolve({ enabled: false }),
    getInstances: () => new Promise(() => {}),
    listTorznabIndexers: () => new Promise(() => {}),
  },
}))
vi.mock("@/components/cross-seed/RssTab", async () => {
  const { useUnsavedMark } = await import("@/components/cross-seed/unsaved")
  return {
    RssTab: ({ unsavedRef }: { unsavedRef: import("@/components/cross-seed/unsaved").UnsavedRef }) => {
      useUnsavedMark(unsavedRef, form.dirty)
      return <div data-testid="tab-rss" />
    },
  }
})
vi.mock("@/components/cross-seed/WebhookTab", () => ({ WebhookTab: () => <div data-testid="tab-webhook" /> }))
vi.mock("@/components/cross-seed/CompletionTab", () => ({ CompletionTab: () => null }))
vi.mock("@/components/cross-seed/LibraryTab", () => ({ LibraryTab: () => null }))
vi.mock("@/components/cross-seed/DirScanTab", () => ({ DirScanTab: () => null }))
vi.mock("@/components/cross-seed/SeasonPacksTab", () => ({ SeasonPacksTab: () => null }))
vi.mock("@/components/cross-seed/MatchingTab", () => ({ MatchingTab: () => null }))
vi.mock("@/components/cross-seed/CategoriesTab", () => ({ CategoriesTab: () => null }))
vi.mock("@/components/cross-seed/AfterInjectionTab", () => ({ AfterInjectionTab: () => null }))
vi.mock("@/components/cross-seed/BlocklistTab", () => ({ BlocklistTab: () => null }))

import { TooltipProvider } from "@/components/ui/tooltip"
import { crossSeedSearchSchema } from "@/components/cross-seed/tabs"
import { MOBILE_QUERY } from "@/hooks/useMediaQuery"
import { CrossSeedPage } from "./CrossSeedPage"

function renderWith(history: RouterHistory) {
  const rootRoute = createRootRoute({ component: Outlet, staticData: { title: null } })
  const crossSeedRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/cross-seed",
    staticData: { title: null },
    validateSearch: crossSeedSearchSchema,
    component: function CrossSeedRoute() {
      const search = crossSeedSearchSchema.parse(useSearch({ strict: false }))
      const navigate = useNavigate()
      return <CrossSeedPage activeTab={search.tab} onTabChange={(tab, { replace }) => void navigate({ to: "/cross-seed", search: { tab }, replace })} />
    },
  })
  const dashboardRoute = createRoute({ getParentRoute: () => rootRoute, path: "/dashboard", staticData: { title: null }, component: () => <p>the dashboard</p> })
  const router = createRouter({
    routeTree: rootRoute.addChildren([crossSeedRoute, dashboardRoute]),
    history,
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  return router
}

const renderAt = (entry: string) => renderWith(createMemoryHistory({ initialEntries: [entry] }))

beforeEach(() => {
  form.dirty = true
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }))
})

describe("CrossSeedPage with unsaved changes", () => {
  it("asks before a link to another page discards them, and stays when the user keeps editing", async () => {
    const router = renderAt("/cross-seed?tab=rss")
    await screen.findByTestId("tab-rss")

    act(() => void router.navigate({ to: "/dashboard" }))
    fireEvent.click(await screen.findByText("form.keepEditing"))

    await waitFor(() => expect(screen.queryByText("form.discardTitle")).toBeNull())
    expect(router.state.location.pathname).toBe("/cross-seed")
    expect(screen.getByTestId("tab-rss")).toBeTruthy()

    act(() => void router.navigate({ to: "/dashboard" }))
    fireEvent.click(await screen.findByText("form.discard"))

    expect(await screen.findByText("the dashboard")).toBeTruthy()
  })

  it("asks when the browser goes back", async () => {
    window.history.replaceState(null, "", "/dashboard")
    const router = renderWith(createBrowserHistory())
    await screen.findByText("the dashboard")
    act(() => void router.navigate({ to: "/cross-seed", search: { tab: "rss" } }))
    await screen.findByTestId("tab-rss")

    act(() => window.history.back())
    expect(await screen.findByText("form.discardTitle")).toBeTruthy()
    expect(screen.getByTestId("tab-rss")).toBeTruthy()

    fireEvent.click(screen.getByText("form.discard"))
    expect(await screen.findByText("the dashboard")).toBeTruthy()
    router.history.destroy()
  })

  it("asks before a shortcut opens another section", async () => {
    const router = renderAt("/cross-seed?tab=rss")
    await screen.findByTestId("tab-rss")

    act(() => void router.navigate({ to: "/cross-seed", search: { tab: "webhook" } }))

    expect(await screen.findByText("form.discardTitle")).toBeTruthy()
    expect(screen.getByTestId("tab-rss")).toBeTruthy()
  })

  it("asks one time when the user opens another section", async () => {
    renderAt("/cross-seed?tab=rss")
    await screen.findByTestId("tab-rss")

    fireEvent.click(screen.getByText("tabs.webhook"))
    fireEvent.click(await screen.findByText("form.discard"))

    expect(await screen.findByTestId("tab-webhook")).toBeTruthy()
    await waitFor(() => expect(screen.queryByText("form.discardTitle")).toBeNull())
  })

  it("asks one time when the back link of a phone returns to the list of sections", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === MOBILE_QUERY, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }))
    window.history.replaceState(null, "", "/cross-seed")
    const router = renderWith(createBrowserHistory())
    fireEvent.click(await screen.findByText("tabs.rss"))
    await screen.findByTestId("tab-rss")

    fireEvent.click(screen.getByRole("button", { name: "pageTitle" }))
    fireEvent.click(await screen.findByText("form.discard"))

    await waitFor(() => expect(screen.queryByTestId("tab-rss")).toBeNull())
    expect(await screen.findByText("tabs.webhook")).toBeTruthy()
    expect(screen.queryByText("form.discardTitle")).toBeNull()
    router.history.destroy()
  })

  it("leaves without a question when nothing changed", async () => {
    form.dirty = false
    const router = renderAt("/cross-seed?tab=rss")
    await screen.findByTestId("tab-rss")

    act(() => void router.navigate({ to: "/dashboard" }))

    expect(await screen.findByText("the dashboard")).toBeTruthy()
  })
})
