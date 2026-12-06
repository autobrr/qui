/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { formatNarrowAge } from "@/lib/dateTimeUtils"
import { DEFAULT_SORT, resultKey, type AddedResults } from "@/lib/search-results"
import { server } from "@/test/msw/server"
import type { InstanceResponse, PreferenceField, TorznabSearchResult } from "@/types"

import { RefreshButton, SearchResults } from "./SearchResults"

const screenSize = vi.hoisted(() => ({ phone: false, wide: false }))
vi.mock("@/hooks/useMediaQuery", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/useMediaQuery")>(),
  useIsPhone: () => screenSize.phone,
  useIsMobile: () => screenSize.phone,
  useMediaQuery: (query: string) => query === "(min-width: 1440px)" && screenSize.wide,
}))

let queryClient = new QueryClient()
function Queries({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}

beforeEach(() => {
  queryClient = new QueryClient()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  screenSize.phone = false
  screenSize.wide = false
})

function result(edit: Partial<TorznabSearchResult>): TorznabSearchResult {
  return {
    indexer: "Aurora", indexerId: 1, title: "Sample.Film.2023.1080p.WEB-RIG", downloadUrl: "http://127.0.0.1/dl/1.torrent",
    infoUrl: "http://127.0.0.1/info/1", size: 1024, seeders: 9, leechers: 1, categoryId: 2000, categoryName: "Movies",
    publishDate: "2026-11-16T09:00:00Z", downloadVolumeFactor: 1, uploadVolumeFactor: 1, guid: "1",
    ...edit,
  }
}

const first = result({ guid: "1", seeders: 30, title: "Sample.Film.2023.2160p.WEB-RIG" })
const second = result({ guid: "2", seeders: 20, indexer: "Cobalt", indexerId: 3, title: "Sample.Film.2023.1080p.BluRay-RIG" })
const third = result({ guid: "3", seeders: 10, title: "Sample.Film.2023.720p.WEB-RIG" })
const instances = [{ id: 1, name: "Stub 1", connected: true }, { id: 2, name: "Stub 2", connected: false }] as InstanceResponse[]

function renderResults(results: TorznabSearchResult[], onAdd = vi.fn(), onOpenInfo = vi.fn(), clients = instances) {
  render(
    <TooltipProvider delayDuration={0}>
      <SearchResults
        results={results}
        partial={false}
        categoryName={() => "Movies"}
        sort={DEFAULT_SORT}
        onSortChange={() => {}}
        onRefresh={() => {}}
        refreshReady
        instances={clients}
        onAdd={onAdd}
        onDownload={() => {}}
        onOpenInfo={onOpenInfo}
      />
    </TooltipProvider>,
    { wrapper: Queries }
  )
  return onAdd
}

function servePreferences() {
  server.use(http.get("*/api/instances/:instanceId/preferences", ({ params }) => {
    const field: PreferenceField = { key: "save_path", value: `/data/${String(params.instanceId)}`, tab: "downloads", section: "saving", control: "path" }
    return HttpResponse.json([field])
  }))
}

const box = (title: string) => screen.getByRole("checkbox", { name: title })
const openMenu = (trigger: HTMLElement) => fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })

describe("SearchResults", () => {
  it("adds the ticked results to the instance that the user picks", () => {
    const onAdd = renderResults([first, second, third])

    fireEvent.click(screen.getByText(first.title))
    fireEvent.click(screen.getByText(third.title), { shiftKey: true })
    const bar = screen.getByRole("region", { name: "Selected results" })
    expect(within(bar).getByText("3 selected")).toBeTruthy()

    fireEvent.click(box(second.title))
    openMenu(within(bar).getByRole("button", { name: /^Add/ }))
    fireEvent.click(screen.getByRole("menuitem", { name: /Stub 2/ }))

    expect(onAdd).toHaveBeenCalledTimes(1)
    expect(onAdd.mock.calls[0][0].map((picked: TorznabSearchResult) => picked.guid)).toEqual(["1", "3"])
    expect(onAdd.mock.calls[0][1]).toBe(2)
  })

  it("loads the preferences of an instance once a pointer or focus reaches its Add item", async () => {
    servePreferences()
    renderResults([first])

    fireEvent.click(box(first.title))
    openMenu(within(screen.getByRole("region", { name: "Selected results" })).getByRole("button", { name: /^Add/ }))
    fireEvent.pointerEnter(screen.getByRole("menuitem", { name: /Stub 2/ }))
    await waitFor(() => expect(queryClient.getQueryData(["instance-preferences", 2])).toEqual({ save_path: "/data/2" }))
    expect(queryClient.getQueryData(["instance-preferences", 1])).toBeUndefined()

    fireEvent.focus(screen.getByRole("menuitem", { name: /Stub 1/ }))
    await waitFor(() => expect(queryClient.getQueryData(["instance-preferences", 1])).toEqual({ save_path: "/data/1" }))
  })

  it("loads the preferences of the only instance once a pointer or focus reaches the Add button", async () => {
    servePreferences()
    renderResults([first], vi.fn(), vi.fn(), [instances[1]])

    fireEvent.pointerEnter(screen.getByRole("button", { name: "Add to Stub 2" }))
    await waitFor(() => expect(queryClient.getQueryData(["instance-preferences", 2])).toEqual({ save_path: "/data/2" }))

    queryClient.removeQueries({ queryKey: ["instance-preferences", 2] })
    fireEvent.click(box(first.title))
    fireEvent.focus(within(screen.getByRole("region", { name: "Selected results" })).getByRole("button", { name: "Add 1 to Stub 2" }))
    await waitFor(() => expect(queryClient.getQueryData(["instance-preferences", 2])).toEqual({ save_path: "/data/2" }))
  })

  it("counts down the wait in the Refresh tooltip while it stays open", () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    render(
      <TooltipProvider delayDuration={0}>
        <RefreshButton ready={false} cooldownUntil={Date.now() + 30_000} onRefresh={() => {}} />
      </TooltipProvider>
    )
    const button = screen.getByRole("button", { name: "Refresh" })
    const trigger = button.parentElement ?? button
    fireEvent.pointerEnter(trigger, { pointerType: "mouse" })
    fireEvent.pointerMove(trigger, { pointerType: "mouse" })
    act(() => void vi.advanceTimersByTime(0))
    expect(screen.getByRole("tooltip").textContent).toBe("Refresh again in 30 s")

    act(() => void vi.advanceTimersByTime(10_000))
    expect(screen.getByRole("tooltip").textContent).toBe("Refresh again in 20 s")
  })

  it("ticks the range from the row ticked before, also when React renders both ticks at once", () => {
    renderResults([first, second, third])

    act(() => {
      fireEvent.click(screen.getByText(first.title))
      fireEvent.click(screen.getByText(third.title), { shiftKey: true })
    })

    expect(within(screen.getByRole("region", { name: "Selected results" })).getByText("3 selected")).toBeTruthy()
  })

  it("shows all results again and drops the selection on a tap of the filtered count", () => {
    renderResults([first, second, third])

    fireEvent.click(box(first.title))
    fireEvent.change(screen.getByRole("textbox", { name: "Filter results..." }), { target: { value: "WEB" } })
    fireEvent.click(box(third.title))
    expect(screen.getByRole("region", { name: "Selected results" }).textContent).toContain("2 selected")
    fireEvent.click(screen.getByRole("button", { name: /2 of 3 results/ }))

    expect(screen.getByText("3 results")).toBeTruthy()
    expect(screen.getAllByRole("row").length).toBe(4)
    expect(screen.queryByRole("region", { name: "Selected results" })).toBeNull()
    expect(screen.getAllByRole("checkbox").every(checkbox => checkbox.getAttribute("aria-checked") === "false")).toBe(true)
  })

  it("keeps the other row actions in a menu below 1440 px, shows each as a button from 1440 px, and a click on one leaves the row unticked", () => {
    renderResults([first])
    expect(screen.queryByRole("button", { name: "Open on indexer" })).toBeNull()
    openMenu(screen.getByRole("button", { name: "More actions" }))
    expect(screen.getAllByRole("menuitem").map(item => item.textContent)).toEqual(["Download .torrent", "Open on indexer", "Copy title"])
    cleanup()

    screenSize.wide = true
    const onOpenInfo = vi.fn()
    renderResults([first, result({ guid: "4", infoUrl: undefined, title: "Sample.Film.2023.480p.WEB-RIG" })], undefined, onOpenInfo)

    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull()
    expect(screen.getAllByRole("button", { name: "Download .torrent" }).length).toBe(2)
    expect(screen.getAllByRole("button", { name: "Copy title" }).length).toBe(2)
    expect(screen.getAllByRole("button", { name: "Open on indexer" }).length).toBe(1)

    fireEvent.click(screen.getByRole("button", { name: "Open on indexer" }))
    expect(onOpenInfo).toHaveBeenCalledWith(first)
    expect(box(first.title).getAttribute("aria-checked")).toBe("false")
  })

  it("names each row button, and the exact date of a result, in a tooltip once a mouse enters the row", async () => {
    screenSize.wide = true
    renderResults([first])
    const row = screen.getAllByRole("row")[1]
    fireEvent.pointerOver(row, { pointerType: "mouse" })

    for (const name of ["Add", "Download .torrent", "Open on indexer", "Copy title"]) {
      const button = screen.getByRole("button", { name })
      fireEvent.pointerEnter(button, { pointerType: "mouse" })
      fireEvent.pointerMove(button, { pointerType: "mouse" })
      await waitFor(() => expect(screen.getByRole("tooltip").textContent).toBe(name))
    }

    const cell = within(row).getAllByText(formatNarrowAge(Date.now() - Date.parse(first.publishDate))).at(-1)!
    fireEvent.pointerEnter(cell, { pointerType: "mouse" })
    fireEvent.pointerMove(cell, { pointerType: "mouse" })
    await waitFor(() => expect(screen.getByRole("tooltip").textContent).toContain("2026"))
  })

  it("names a row button in a tooltip also when Chrome reports the mouse as coming from the parent of a button that the row above rebuilt", async () => {
    screenSize.wide = true
    renderResults([first, second])
    const [, above, below] = screen.getAllByRole("row")
    const rebuilt = within(above).getByRole("button", { name: "Copy title" })
    const actions = rebuilt.parentElement!
    fireEvent.pointerOver(rebuilt, { pointerType: "mouse" })
    expect(rebuilt.isConnected).toBe(false)

    fireEvent.pointerOver(within(below).getByRole("button", { name: "Copy title" }), { pointerType: "mouse", relatedTarget: actions })
    const button = within(below).getByRole("button", { name: "Copy title" })
    fireEvent.pointerEnter(button, { pointerType: "mouse" })
    fireEvent.pointerMove(button, { pointerType: "mouse" })
    await waitFor(() => expect(screen.getByRole("tooltip").textContent).toBe("Copy title"))
  })

  it("shows the exact date of a result on a tap of its age, and the tap leaves the row unticked", async () => {
    renderResults([first])
    const age = screen.getAllByText(formatNarrowAge(Date.now() - Date.parse(first.publishDate)))[0]

    fireEvent.pointerDown(age, { pointerType: "touch" })
    fireEvent.click(age)

    await waitFor(() => expect(screen.getByRole("tooltip").textContent).toContain("2026"))
    expect(box(first.title).getAttribute("aria-checked")).toBe("false")
  })

  it("names a focused row button in a tooltip after the first Tab press", async () => {
    screenSize.wide = true
    renderResults([first])

    fireEvent.keyDown(document.body, { key: "Tab" })
    const button = screen.getByRole("button", { name: "Copy title" })
    fireEvent.keyDown(button, { key: "Tab" })
    fireEvent.focus(button)

    await waitFor(() => expect(screen.getByRole("tooltip").textContent).toBe("Copy title"))
  })

  it("offers no action that a result cannot do, and a tap on its actions leaves the row unticked", () => {
    const noPage = result({ infoUrl: undefined })
    const onAdd = renderResults([noPage])

    expect(screen.queryByRole("button", { name: "Open on indexer" })).toBeNull()
    openMenu(screen.getByRole("button", { name: "More actions" }))
    const items = screen.getAllByRole("menuitem").map(item => item.textContent)
    expect(items).toEqual(["Download .torrent", "Copy title"])
    expect(screen.queryAllByRole("menuitem").some(item => item.getAttribute("aria-disabled") === "true")).toBe(false)

    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    const add = screen.getAllByRole("button", { name: "Add" }).at(-1)!
    fireEvent.click(add)
    openMenu(add)
    fireEvent.click(screen.getByRole("menuitem", { name: /Stub 1/ }))
    expect(onAdd).toHaveBeenCalledWith([noPage], 1)
    expect(box(noPage.title).getAttribute("aria-checked")).toBe("false")
    fireEvent.click(add.closest("td")!)
    expect(box(noPage.title).getAttribute("aria-checked")).toBe("false")
    expect(screen.queryByRole("region", { name: "Selected results" })).toBeNull()
  })

  it("marks a result that reached a client and drops it from the selection, and names the count on the add button", () => {
    const view = (added: AddedResults) => (
      <TooltipProvider delayDuration={0}>
        <SearchResults
          results={[first, second]}
          partial={false}
          added={added}
          categoryName={() => "Movies"}
          sort={DEFAULT_SORT}
          onSortChange={() => {}}
          onRefresh={() => {}}
          refreshReady
          instances={instances}
          onAdd={() => {}}
          onDownload={() => {}}
          onOpenInfo={() => {}}
        />
      </TooltipProvider>
    )
    const { rerender } = render(view(new Map()), { wrapper: Queries })
    fireEvent.click(box(first.title))
    fireEvent.click(box(second.title))
    expect(within(screen.getByRole("region", { name: "Selected results" })).getByRole("button", { name: "Add 2" })).toBeTruthy()

    rerender(view(new Map([[resultKey(first), ["Stub 1"]]])))

    expect(screen.getAllByText("Added to Stub 1").length).toBeGreaterThan(0)
    expect(box(first.title).getAttribute("aria-checked")).toBe("false")
    expect(within(screen.getByRole("region", { name: "Selected results" })).getByText("1 selected")).toBeTruthy()
  })
})
