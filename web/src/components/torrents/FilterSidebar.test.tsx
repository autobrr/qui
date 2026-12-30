/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { instanceCapabilitiesQuery } from "@/hooks/useInstanceCapabilities"
import { _resetClientSettingsForTests } from "@/lib/client-settings"
import { makeFilters } from "@/test/mockFilters"
import type { InstanceCapabilities } from "@/types"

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

const known = { supportsSubcategories: true, webAPIVersion: "2.11.4" }

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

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

  it.each([
    { waitsFor: "the capabilities", instanceId: 2, before: { preferences: true, list: true } },
    { waitsFor: "the qBittorrent version", instanceId: 2, before: { capabilities: { supportsSubcategories: false }, preferences: true, list: true } },
    { waitsFor: "the subcategory preference", instanceId: 2, before: { capabilities: known, list: true } },
    { waitsFor: "the category list", instanceId: 2, before: { capabilities: known, preferences: true } },
    { waitsFor: "the category list of the unified view", instanceId: 0, before: {} },
  ])("keeps the stored subcategories after a reload until $waitsFor arrives, then adds the new one", ({ instanceId, before }) => {
    const onFilterChange = vi.fn()
    const client = newClient()
    const arrive = ({ capabilities, preferences, list }: { capabilities?: Partial<InstanceCapabilities>, preferences?: boolean, list?: boolean }) => {
      if (capabilities) client.setQueryData(instanceCapabilitiesQuery(2).queryKey, capabilities)
      if (preferences) client.setQueryData(["instance-preferences", 2], { use_subcategories: true })
      return sidebar({
        instanceId,
        onFilterChange,
        selectedFilters: makeFilters({ categories: ["movies"], expandedCategories: ["movies", "movies/old"] }),
        ...(list ? { useSubcategories: true } : { categories: undefined, torrentCounts: undefined }),
      }, client)
    }
    const { rerender } = render(arrive(before))

    expect(onFilterChange).not.toHaveBeenCalled()

    act(() => rerender(arrive({ capabilities: known, preferences: true, list: true })))

    expect(onFilterChange).toHaveBeenLastCalledWith(expect.objectContaining({ expandedCategories: ["movies", "movies/hd"] }))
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

  it("lists the categories of the last instance by their full names, apart from the folds of the next instance", () => {
    localStorage.setItem("qui-collapsed-categories-2", JSON.stringify(["movies"]))
    const client = newClient()
    client.setQueryData(instanceCapabilitiesQuery(2).queryKey, { supportsSubcategories: true, subcategoriesAlwaysEnabled: true })
    render(sidebar({ isStaleData: true }, client))

    expect(screen.getByText("movies")).not.toBeNull()
    expect(screen.getByText("movies/hd")).not.toBeNull()
  })
})

describe("FilterSidebar Scheduled delete status", () => {
  const counts = (scheduled: number) => ({ ...lastInstance.torrentCounts, "status:downloading": 1, "status:scheduled_delete": scheduled })

  it("shows the Scheduled delete entry with its count", () => {
    render(sidebar({ torrentCounts: counts(3) }))

    const label = screen.getByText("filterSidebar.states.scheduledDelete").closest("label")
    expect(label?.textContent).toContain("3")
  })

  it("hides the Scheduled delete entry with the other empty entries when no torrent is scheduled", () => {
    render(sidebar({ torrentCounts: counts(0) }))

    expect(screen.getByText("filterSidebar.states.downloading")).not.toBeNull()
    expect(screen.queryByText("filterSidebar.states.scheduledDelete")).toBeNull()
  })
})
