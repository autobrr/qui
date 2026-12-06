/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { instanceCapabilitiesQuery } from "@/hooks/useInstanceCapabilities"
import { _resetClientSettingsForTests } from "@/lib/client-settings"
import { makeFilters } from "@/test/mockFilters"

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: "en", language: "en" } }),
}))

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const search = {}
  const navigate = vi.fn()
  return {
    ...(await importOriginal<typeof import("@tanstack/react-router")>()),
    useSearch: () => search,
    useNavigate: () => navigate,
  }
})

vi.mock("@/contexts/SyncStreamContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/contexts/SyncStreamContext")>()),
  useActivityStream: () => {},
}))

vi.mock("@/lib/api", () => ({
  api: new Proxy({}, { get: () => () => new Promise(() => {}) }),
}))

import { FilterSidebar } from "./FilterSidebar"

type SidebarProps = ComponentProps<typeof FilterSidebar>

const lastInstance = {
  categories: { movies: { name: "movies", savePath: "" }, "movies/hd": { name: "movies/hd", savePath: "" } },
  tags: ["keep"],
  torrentCounts: { "category:movies": 3, "category:movies/hd": 2, "tag:keep": 2, "tracker:tracker.example.invalid": 5 },
}

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

function clientWithSubcategoriesOn(instanceId: number) {
  const client = newClient()
  client.setQueryData(instanceCapabilitiesQuery(instanceId).queryKey, { supportsSubcategories: true, subcategoriesAlwaysEnabled: true })
  return client
}

function sidebar(props: Partial<SidebarProps>, client = newClient()) {
  return (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <FilterSidebar instanceId={2} selectedFilters={makeFilters()} onFilterChange={vi.fn()} {...lastInstance} {...props} />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
})

afterEach(cleanup)

describe("FilterSidebar while the next instance loads", () => {
  it("keeps the lists of the last instance on screen, out of reach", () => {
    render(sidebar({ isStaleData: true }))

    for (const name of ["movies", "keep", "tracker.example.invalid"]) {
      expect(screen.getByText(name).closest("[inert]")).not.toBeNull()
    }
    expect(screen.getByText("filterSidebar.loading")).not.toBeNull()
  })

  it("leaves the status filters and the saved views in reach", () => {
    render(sidebar({ isStaleData: true }))

    for (const name of ["filterSidebar.status", "filterSidebar.views.title"]) {
      expect(screen.getByText(name).closest("[inert]")).toBeNull()
    }
  })

  it("leaves the lists in reach once the instance has loaded", () => {
    render(sidebar({ isStaleData: false }))

    expect(screen.getByText("movies").closest("[inert]")).toBeNull()
    expect(screen.queryByText("filterSidebar.loading")).toBeNull()
  })

  it("adds the subcategories of a picked category only from the lists of the instance on screen", () => {
    const onFilterChange = vi.fn()
    const props = { instanceId: 0, useSubcategories: true, selectedFilters: makeFilters({ categories: ["movies"] }), onFilterChange }
    const { rerender } = render(sidebar({ ...props, isStaleData: true }))

    expect(onFilterChange).not.toHaveBeenCalled()

    rerender(sidebar({ ...props, isStaleData: false }))

    expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({ expandedCategories: ["movies", "movies/hd"] }))
  })

  it("drops a folded category that is gone only from the lists of the instance on screen", () => {
    const folded = "qui-collapsed-categories-0"
    localStorage.setItem(folded, JSON.stringify(["tv"]))
    const props = { instanceId: 0, useSubcategories: true }
    const { rerender } = render(sidebar({ ...props, isStaleData: true }))

    expect(localStorage.getItem(folded)).toBe(JSON.stringify(["tv"]))

    rerender(sidebar({ ...props, isStaleData: false }))

    expect(localStorage.getItem(folded)).toBe(JSON.stringify([]))
  })

  it("shows the lists of the last instance, not the cached lists of the next one", () => {
    const client = newClient()
    client.setQueryData(["instance-metadata", 2], { categories: { tv: { name: "tv", savePath: "" } }, tags: ["other"] })
    render(sidebar({ isStaleData: true }, client))

    expect(screen.getByText("movies")).not.toBeNull()
    expect(screen.getByText("keep")).not.toBeNull()
    expect(screen.queryByText("tv")).toBeNull()
    expect(screen.queryByText("other")).toBeNull()
  })

  it("keeps the category tree of the last instance until the next instance is in", () => {
    const client = clientWithSubcategoriesOn(1)
    const { rerender } = render(sidebar({ instanceId: 1 }, client))

    expect(screen.getByText("hd")).not.toBeNull()

    rerender(sidebar({ instanceId: 2, isStaleData: true }, client))

    expect(screen.getByText("hd")).not.toBeNull()
    expect(screen.queryByText("movies/hd")).toBeNull()
  })

  it("keeps the categories of the last instance folded until the next instance is in", () => {
    localStorage.setItem("qui-collapsed-categories-1", JSON.stringify(["movies"]))
    const client = clientWithSubcategoriesOn(1)
    const { rerender } = render(sidebar({ instanceId: 1 }, client))

    expect(screen.queryByText("hd")).toBeNull()

    rerender(sidebar({ instanceId: 2, isStaleData: true }, client))

    expect(screen.getByText("movies")).not.toBeNull()
    expect(screen.queryByText("hd")).toBeNull()
    expect(screen.queryByText("movies/hd")).toBeNull()
  })

  it("shows the lists of the next instance once it is in", () => {
    const client = clientWithSubcategoriesOn(1)
    const { rerender } = render(sidebar({ instanceId: 1 }, client))
    rerender(sidebar({ instanceId: 2, isStaleData: true }, client))

    const next = { categories: { tv: { name: "tv", savePath: "" } }, tags: ["other"], torrentCounts: { "category:tv": 1, "tag:other": 1 } }
    rerender(sidebar({ instanceId: 2, isStaleData: false, ...next }, client))

    expect(screen.getByText("tv")).not.toBeNull()
    expect(screen.getByText("other")).not.toBeNull()
    expect(screen.queryByText("movies")).toBeNull()
    expect(screen.queryByText("keep")).toBeNull()
  })
})
