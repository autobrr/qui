/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TorrentTableOptimized } from "@/components/torrents/TorrentTableOptimized"
import { TooltipProvider } from "@/components/ui/tooltip"
import { MobileScrollProvider } from "@/contexts/MobileScrollContext"
import { TorrentSelectionProvider, useTorrentSelectionSummary } from "@/contexts/TorrentSelectionContext"
import { BulkActionProvider } from "@/components/torrents/bulk-actions/BulkActionProvider"
import { useBulkActions } from "@/components/torrents/bulk-actions/bulk-actions-context"
import { MOBILE_QUERY } from "@/hooks/useMediaQuery"
import { usePersistedColumnFilters } from "@/hooks/usePersistedColumnFilters"
import { usePersistedColumnSorting } from "@/hooks/usePersistedColumnSorting"
import { api } from "@/lib/api"
import { _resetClientSettingsForTests, TORRENT_VIEW_MODE_KEYS } from "@/lib/client-settings"
import { columnFiltersToExpr } from "@/lib/column-filter-utils"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, renderHook, waitFor, within } from "@testing-library/react"
import type { ComponentProps, ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { makeTorrent } from "@/test/mockTorrent"
import { makeFilters } from "@/test/mockFilters"
import type { ActionTarget } from "@/lib/torrent-selection"
import { formatBytes } from "@/lib/utils"
import type { InstanceCapabilities, LocalCrossSeedMatch, Torrent } from "@/types"

const scenario = vi.hoisted(() => ({
  routeSearch: "",
  isCrossSeedFiltering: false,
  totalCount: 3,
  rows: undefined as Torrent[] | undefined,
  totalSize: 0,
  copyGroupsReady: undefined as boolean | undefined,
  listOptions: undefined as { groupCopies?: boolean } | undefined,
  isDemo: false,
  capabilities: undefined as InstanceCapabilities | undefined,
  streamError: null as string | null,
  streamRetrying: false,
  showsPreviousScope: false,
  isLoading: false,
  isLoadingMore: false,
  hasLoadedAll: true,
}))
const controller = vi.hoisted(() => ({ current: undefined as undefined | { loadedRows: number; reportNearEnd: () => void } }))

const torrents = [
  makeTorrent({ hash: "hash-aaa", name: "Alpha Release", state: "downloading", progress: 0.5 }),
  makeTorrent({ hash: "hash-bbb", name: "Bravo Release", state: "uploading", progress: 1 }),
  makeTorrent({ hash: "hash-ccc", name: "Charlie Release", state: "stalledUP", progress: 1 }),
]

vi.mock("react-i18next", async (importOriginal) => {
  const translation = {
    t: (key: string | string[], options?: Record<string, unknown>) =>
      typeof key === "string" && key.startsWith("copyGroups.") && options ? `${key} ${JSON.stringify(options)}` : key,
    i18n: { resolvedLanguage: "en", language: "en" },
  }
  return {
    ...(await importOriginal<typeof import("react-i18next")>()),
    useTranslation: () => translation,
  }
})

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const search = { get q() { return scenario.routeSearch || undefined } }
  const navigate = vi.fn()
  return {
    ...(await importOriginal<typeof import("@tanstack/react-router")>()),
    useSearch: () => search,
    useNavigate: () => navigate,
  }
})

vi.mock("@/contexts/SyncStreamContext", async (importOriginal) => {
  const streamState = {
    connected: false,
    error: null,
    lastMeta: undefined,
    retrying: false,
    nextRetryAt: undefined,
    retryAttempt: 0,
  }
  return {
    ...(await importOriginal<typeof import("@/contexts/SyncStreamContext")>()),
    useSyncStream: () => streamState,
  }
})

vi.mock("@tanstack/react-virtual", () => {
  const screenRows = 20
  let count = 0
  let items: { index: number; key: number; start: number; size: number }[] = []
  const virtualizer = {
    getVirtualItems: () => items,
    getTotalSize: () => count * 40,
    measure: vi.fn(),
    scrollToOffset: vi.fn(),
    scrollToIndex: vi.fn(),
  }
  return {
    useVirtualizer: (options: { count: number }) => {
      if (options.count !== count) {
        count = options.count
        items = Array.from({ length: Math.min(count, screenRows) }, (_, index) => ({ index, key: index, start: index * 40, size: 40 }))
      }
      return virtualizer
    },
  }
})

vi.mock("@/hooks/useTorrentListController", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useTorrentListController")>()
  return {
    ...actual,
    useTorrentListController: (params: Parameters<typeof actual.useTorrentListController>[0]) => {
      const result = actual.useTorrentListController(params)
      controller.current = result
      return result
    },
  }
})

vi.mock("@/lib/demo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/demo")>()),
  get isDemo() { return scenario.isDemo },
}))


vi.mock("@/lib/api", () => ({
  api: new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, {
    get: (target, prop: string) => (target[prop] ??= vi.fn(() => Promise.resolve(undefined))),
  }),
}))

vi.mock("@/hooks/useTrackerIcons", () => {
  const result = { data: {} as Record<string, string> }
  return { useTrackerIcons: () => result }
})
vi.mock("@/hooks/useTrackerCustomizations", () => {
  const result = { data: [] as unknown[] }
  return { useTrackerCustomizations: () => result }
})

vi.mock("@/hooks/useTorrentsList", () => {
  let result: Record<string, unknown> | undefined
  return {
    TORRENT_STREAM_POLL_INTERVAL_SECONDS: 2,
    useTorrentsList: (_instanceId: number, options: { groupCopies?: boolean }) => {
      scenario.listOptions = options
      result ??= {
        get torrents() { return scenario.rows ?? torrents },
        get totalCount() { return scenario.totalCount },
        stats: {
          total: torrents.length,
          downloading: 1,
          seeding: 2,
          paused: 0,
          error: 0,
          totalDownloadSpeed: 0,
          totalUploadSpeed: 0,
          totalDownloadData: 0,
          totalUploadData: 0,
          get totalSize() { return scenario.totalSize },
        },
        counts: { status: {}, categories: {}, tags: {}, trackers: {} },
        categories: {},
        tags: [] as string[],
        trackerHealthSupported: false,
        serverState: null,
        get capabilities() { return scenario.capabilities },
        useSubcategories: false,
        get isLoading() { return scenario.isLoading },
        get showsPreviousScope() { return scenario.showsPreviousScope },
        isCachedData: false,
        isStaleData: false,
        get isLoadingMore() { return scenario.isLoadingMore },
        get hasLoadedAll() { return scenario.hasLoadedAll },
        loadMore: vi.fn(),
        streamConnected: false,
        streamMeta: undefined,
        isStreaming: false,
        get streamError() { return scenario.streamError },
        get streamRetrying() { return scenario.streamRetrying },
        streamNextRetryAt: undefined,
        streamRetryAttempt: 0,
        get isCrossSeedFiltering() { return scenario.isCrossSeedFiltering },
        get copyGroupsReady() { return scenario.copyGroupsReady },
        isCrossInstanceEndpoint: false,
      }
      return result
    },
  }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  delete (document as { execCommand?: unknown }).execCommand
})

function isRowChecked(container: HTMLElement, name: string) {
  const row = within(container).getByText(name).closest(".cursor-pointer")
  return row?.querySelector("[role=\"checkbox\"]")?.getAttribute("aria-checked") === "true"
}

function checkedRows(container: HTMLElement) {
  return torrents.map(t => t.name).filter(name => isRowChecked(container, name))
}

let publishedTarget: ActionTarget | undefined
let publishedSwitching: boolean | undefined
let bulkPick: ReturnType<typeof useBulkActions>["pick"] = () => {}
let bulkCanRun: ReturnType<typeof useBulkActions>["canRun"] = () => ({ canRun: false, reason: "empty" })
function PublishedTargetProbe() {
  const summary = useTorrentSelectionSummary()
  publishedTarget = summary?.actionTarget
  publishedSwitching = summary?.listFacts.isSwitching
  const bulk = useBulkActions()
  bulkPick = bulk.pick
  bulkCanRun = bulk.canRun
  return null
}

async function pauseFromMenu(container: HTMLElement, name: string, findByRole: (role: string, options: { name: RegExp }) => Promise<HTMLElement>) {
  fireEvent.contextMenu(within(container).getByText(name))
  fireEvent.click(await findByRole("menuitem", { name: /^contextMenu\.pause/ }))
  await waitFor(() => expect(api.bulkAction).toHaveBeenCalled())
  const [, body] = vi.mocked(api.bulkAction).mock.calls[0]
  return body.selectAll ? undefined : body.hashes
}

function renderTable(props: Partial<ComponentProps<typeof TorrentTableOptimized>> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <MobileScrollProvider>
          <TorrentSelectionProvider>
            <BulkActionProvider>
              <PublishedTargetProbe />
              {children}
            </BulkActionProvider>
          </TorrentSelectionProvider>
        </MobileScrollProvider>
      </TooltipProvider>
    </QueryClientProvider>
  )
  return render(<TorrentTableOptimized instanceId={1} filters={makeFilters()} {...props} />, { wrapper })
}

describe("TorrentTableOptimized smoke", () => {
  beforeEach(() => {
    localStorage.clear()
    _resetClientSettingsForTests()
    scenario.routeSearch = ""
    scenario.isCrossSeedFiltering = false
    scenario.totalCount = torrents.length
    scenario.rows = undefined
    scenario.capabilities = undefined
    scenario.showsPreviousScope = false
    scenario.isLoading = false
    scenario.isLoadingMore = false
    scenario.hasLoadedAll = true
  })

  it("renders a row for each torrent", () => {
    const { container } = renderTable()
    expect(container.textContent).toContain("Alpha Release")
    expect(container.textContent).toContain("Bravo Release")
    expect(container.textContent).toContain("Charlie Release")
  })

  it("toggles row selection via the header select-all checkbox", () => {
    const { container } = renderTable()
    const checkboxes = container.querySelectorAll("[role=\"checkbox\"]")
    expect(checkboxes.length).toBeGreaterThan(0)
    const header = checkboxes[0]
    expect(header.getAttribute("aria-checked")).not.toBe("true")
    fireEvent.click(header)
    const checkedRowsAfter = within(container).getAllByRole("checkbox").filter(
      (cb) => cb !== header && cb.getAttribute("aria-checked") === "true"
    )
    expect(checkedRowsAfter.length).toBeGreaterThan(0)
  })

  it("takes no Select all from the header checkbox or the shortcut while the rows of the previous filter show", () => {
    scenario.showsPreviousScope = true
    const { container } = renderTable()

    fireEvent.click(container.querySelectorAll("[role=\"checkbox\"]")[0])
    fireEvent.keyDown(document.body, { key: "a", ctrlKey: true })
    fireEvent.keyDown(document.body, { key: "a", metaKey: true })

    expect(publishedTarget?.kind).not.toBe("selectAll")
    expect(checkedRows(container)).toEqual([])
    expect(publishedSwitching).toBe(true)
    expect(bulkCanRun("torrent.pause", { kind: "ticks", hashes: ["hash-aaa"], count: 1, previewTorrents: [torrents[0]] })).toEqual({ canRun: false, reason: "switching" })
  })

  it("publishes isSwitching while an instance switch loads, and clears it once loaded", () => {
    scenario.isLoading = true
    const view = renderTable()
    expect(publishedSwitching).toBe(true)

    scenario.isLoading = false
    view.rerender(<TorrentTableOptimized instanceId={2} filters={makeFilters()} />)
    expect(publishedSwitching).toBe(false)
  })

  it("clears column filters without clearing sidebar filters or sorting", () => {
    localStorage.setItem("qui-column-filters-1", JSON.stringify([{ columnId: "ratio", operation: "lt", value: "1" }]))
    localStorage.setItem("qui-column-sorting:1", JSON.stringify([{ id: "added_on", desc: true }]))
    const columns = renderHook(() => usePersistedColumnFilters(1))
    const sorting = renderHook(() => usePersistedColumnSorting([], 1))
    const onFilterChange = vi.fn()
    const { getByRole } = renderTable({ filters: makeFilters({ categories: ["Movies"] }), onFilterChange })

    fireEvent.click(getByRole("button", { name: "tableView.clearAllColumnFilters" }))

    expect(columns.result.current[0]).toEqual([])
    expect(sorting.result.current[0]).toEqual([{ id: "added_on", desc: true }])
    expect(onFilterChange).not.toHaveBeenCalled()
  })

  it("plain click in select all mode selects only the clicked row", async () => {
    const { container, findByRole } = renderTable()
    fireEvent.click(container.querySelector("[role=\"checkbox\"]") as Element)
    expect(checkedRows(container)).toEqual(["Alpha Release", "Bravo Release", "Charlie Release"])

    fireEvent.click(within(container).getByText("Bravo Release"))

    expect(checkedRows(container)).toEqual(["Bravo Release"])
    expect(await pauseFromMenu(container, "Bravo Release", findByRole)).toEqual(["hash-bbb"])
  })

  it("plain click on a row in a multi-selection selects only that row", () => {
    const { container } = renderTable()
    fireEvent.click(within(container).getByText("Alpha Release"))
    fireEvent.click(within(container).getByText("Bravo Release"), { ctrlKey: true })
    expect(checkedRows(container)).toEqual(["Alpha Release", "Bravo Release"])

    fireEvent.click(within(container).getByText("Alpha Release"))

    expect(checkedRows(container)).toEqual(["Alpha Release"])
  })

  it("right-click on a row outside the selection selects only that row", async () => {
    const { container, findByRole } = renderTable()
    fireEvent.click(container.querySelector("[role=\"checkbox\"]") as Element)
    fireEvent.click(within(container).getByText("Alpha Release"), { ctrlKey: true })
    expect(checkedRows(container)).toEqual(["Bravo Release", "Charlie Release"])

    expect(await pauseFromMenu(container, "Alpha Release", findByRole)).toEqual(["hash-aaa"])
    expect(checkedRows(container)).toEqual(["Alpha Release"])
  })

  it("shift-click after a right-click on a row outside the selection ranges from the right-clicked row", () => {
    const { container } = renderTable()
    fireEvent.click(within(container).getByText("Alpha Release"))
    fireEvent.contextMenu(within(container).getByText("Charlie Release"))

    fireEvent.click(within(container).getByText("Bravo Release"), { shiftKey: true })

    expect(checkedRows(container)).toEqual(["Bravo Release", "Charlie Release"])
  })

  it("click on the open row closes it when select all reaches only that row", () => {
    const onTorrentSelect = vi.fn()
    const { container } = renderTable({ selectedTorrent: torrents[1], onTorrentSelect })
    fireEvent.click(container.querySelector("[role=\"checkbox\"]") as Element)
    fireEvent.click(within(container).getByText("Alpha Release"), { ctrlKey: true })
    fireEvent.click(within(container).getByText("Charlie Release"), { ctrlKey: true })
    expect(checkedRows(container)).toEqual(["Bravo Release"])

    fireEvent.click(within(container).getByText("Bravo Release"))

    expect(onTorrentSelect).toHaveBeenLastCalledWith(null)
    expect(checkedRows(container)).toEqual([])
  })

  it("click on the open row keeps the panel open until the row is the only selection", () => {
    const onTorrentSelect = vi.fn()
    const { container } = renderTable({ selectedTorrent: torrents[1], onTorrentSelect })
    fireEvent.click(container.querySelector("[role=\"checkbox\"]") as Element)

    fireEvent.click(within(container).getByText("Bravo Release"))
    expect(onTorrentSelect).not.toHaveBeenCalled()
    expect(checkedRows(container)).toEqual(["Bravo Release"])

    fireEvent.click(within(container).getByText("Bravo Release"))
    expect(onTorrentSelect).toHaveBeenLastCalledWith(null)
    expect(checkedRows(container)).toEqual([])
  })

  it("right-click shows one Rename Torrent item that opens the Rename Torrent dialog", async () => {
    const { container, findByRole, queryByRole, findByText } = renderTable()
    fireEvent.contextMenu(within(container).getByText("Alpha Release"))
    fireEvent.keyDown(await findByRole("menuitem", { name: "contextMenu.more" }), { key: "ArrowRight" })

    const item = await findByRole("menuitem", { name: "renameSubmenu.renameTorrent" })
    expect(item.getAttribute("aria-disabled")).toBeNull()
    for (const name of ["renameSubmenu.rename", "renameSubmenu.renameFile", "renameSubmenu.renameFolder"]) {
      expect(queryByRole("menuitem", { name })).toBeNull()
    }

    fireEvent.click(item)
    expect(await findByText("dialogs.renameTorrent.title")).toBeTruthy()
  })

  it("disables Rename Torrent when the Action target holds more than one torrent", async () => {
    const { container, findByRole } = renderTable()
    fireEvent.click(within(container).getByText("Alpha Release"))
    fireEvent.click(within(container).getByText("Bravo Release"), { ctrlKey: true })
    fireEvent.contextMenu(within(container).getByText("Bravo Release"))
    fireEvent.keyDown(await findByRole("menuitem", { name: "contextMenu.more" }), { key: "ArrowRight" })

    const item = await findByRole("menuitem", { name: "contextMenu.renameSingleOnly" })
    expect(item.getAttribute("aria-disabled")).toBe("true")
  })

  it("hides Rename Torrent when the instance cannot rename torrents", async () => {
    scenario.capabilities = { supportsRenameTorrent: false } as InstanceCapabilities
    const { container, findByRole, queryByRole } = renderTable()
    fireEvent.contextMenu(within(container).getByText("Alpha Release"))

    await findByRole("menuitem", { name: "contextMenu.viewDetails" })
    fireEvent.keyDown(await findByRole("menuitem", { name: "contextMenu.more" }), { key: "ArrowRight" })
    await findByRole("menuitem", { name: "contextMenu.enableSequentialDownload" })
    expect(queryByRole("menuitem", { name: "renameSubmenu.renameTorrent" })).toBeNull()
  })

  it("keeps backend-matched rows when a multi-word search meets the cross-seed filter", () => {
    scenario.routeSearch = "release a"
    scenario.isCrossSeedFiltering = true
    const { container } = renderTable()
    expect(container.textContent).toContain("Alpha Release")
    expect(container.textContent).toContain("Bravo Release")
  })

  it("copy-all names past the loaded rows sends the column filter AND the filter expression", async () => {
    const expr = "Ratio > 1"
    const columnFilter = { columnId: "name", operation: "contains", value: "Release" } as const
    localStorage.setItem("qui-column-filters-1", JSON.stringify([columnFilter]))
    scenario.totalCount = 10
    vi.mocked(api.getTorrentField).mockResolvedValue({ values: ["Alpha Release"], total: 1 })
    document.execCommand = vi.fn(() => true)
    const { container, findByRole } = renderTable({ filters: makeFilters({ expr }) })

    fireEvent.click(container.querySelector("[role=\"checkbox\"]") as Element)
    fireEvent.contextMenu(within(container).getByText("Alpha Release"))
    fireEvent.keyDown(await findByRole("menuitem", { name: "contextMenu.copy" }), { key: "ArrowRight" })
    fireEvent.click(await findByRole("menuitem", { name: "contextMenu.copyName" }))

    await waitFor(() => expect(api.getTorrentField).toHaveBeenCalled())
    const [, field, request] = vi.mocked(api.getTorrentField).mock.calls[0]
    expect(field).toBe("name")
    expect(request.filters?.expr).toBe(`(${columnFiltersToExpr([columnFilter])}) && (${expr})`)
  })

  it("copy-all names in cross-seed mode copies the rows the column filter left visible", async () => {
    localStorage.setItem("qui-column-filters-1", JSON.stringify([{ columnId: "name", operation: "contains", value: "Alpha" }]))
    scenario.isCrossSeedFiltering = true
    let copied = ""
    document.execCommand = vi.fn(() => {
      copied = (document.activeElement as HTMLTextAreaElement).value
      return true
    })
    const { container, findByRole } = renderTable({ filters: makeFilters({ expr: "Hash == \"hash-aaa\" || Hash == \"hash-bbb\"" }) })
    expect(container.textContent).not.toContain("Bravo Release")

    fireEvent.click(container.querySelector("[role=\"checkbox\"]") as Element)
    fireEvent.contextMenu(within(container).getByText("Alpha Release"))
    fireEvent.keyDown(await findByRole("menuitem", { name: "contextMenu.copy" }), { key: "ArrowRight" })
    fireEvent.click(await findByRole("menuitem", { name: "contextMenu.copyName" }))

    await waitFor(() => expect(copied).toBe("Alpha Release"))
    expect(api.getTorrentField).not.toHaveBeenCalled()
  })
})

function copyGroupRows(overrides: { top?: Partial<Torrent>; sorted?: Partial<Torrent>; third?: Partial<Torrent> } = {}) {
  return [
    makeTorrent({ hash: "hash-top", name: "Delta Release", added_on: 1_700_000_000, priority: 0, copy_group: { id: "g1", first_sorted: { instance_id: 1, hash: "hash-sorted" } }, ...overrides.top }),
    makeTorrent({ hash: "hash-sorted", name: "Delta Release copy B", added_on: 1_750_000_000, copy_group: { id: "g1" }, ...overrides.sorted }),
    makeTorrent({ hash: "hash-third", name: "Delta Release copy C", added_on: 1_710_000_000, copy_group: { id: "g1" }, ...overrides.third }),
    makeTorrent({ hash: "hash-plain", name: "Echo Release", added_on: 1_720_000_000 }),
  ]
}

const pills = (container: HTMLElement) => Array.from(container.querySelectorAll<HTMLButtonElement>("[role=grid] button[aria-label^=\"copyGroups.\"]"))
const warnings = (container: HTMLElement) => container.querySelectorAll<HTMLButtonElement>("[role=grid] button[aria-label^=\"copyGroups.labelWithProblem\"]")
const rowOf = (container: HTMLElement, name: string) => within(container).getByText(name).closest(".cursor-pointer") as HTMLElement
const cellOf = (row: HTMLElement, columnId: string) => row.querySelector(`[data-torrent-column-measure="${columnId}"]`) as HTMLElement

const GROUP_COPIES_KEY = "qui-group-copies"

const groupSwitch = (view: ReturnType<typeof render>) => view.getByRole("button", { name: "copyGroups.groupCopies" })

function renderGroups(rows: Torrent[], props: Partial<ComponentProps<typeof TorrentTableOptimized>> = {}) {
  localStorage.setItem(GROUP_COPIES_KEY, "true")
  scenario.rows = rows
  scenario.totalCount = rows.length
  scenario.copyGroupsReady = true
  const view = renderTable(props)
  return {
    ...view,
    showRows(next: Torrent[]) {
      scenario.rows = next
      view.rerender(<TorrentTableOptimized instanceId={1} filters={makeFilters()} {...props} onFilteredDataUpdate={vi.fn()} />)
    },
  }
}

describe("TorrentTableOptimized Copy groups", () => {
  beforeEach(() => {
    localStorage.clear()
    _resetClientSettingsForTests()
    scenario.routeSearch = ""
    scenario.isCrossSeedFiltering = false
    scenario.rows = undefined
    scenario.totalSize = 0
    scenario.copyGroupsReady = undefined
  })

  it("shows no pill on rows with no group id", () => {
    scenario.rows = [...torrents.slice(0, 2), makeTorrent({ hash: "hash-err", name: "Error Release", state: "error" })]
    const { container } = renderTable()

    expect(pills(container)).toEqual([])
    expect(warnings(container).length).toBe(0)
    expect(container.textContent).not.toContain("copyGroups.badge")
  })

  it("gives the grid an unknown row count on a grouped list and the torrent total on a flat list", () => {
    scenario.totalCount = 40
    const flat = renderTable()
    expect(flat.container.querySelector("[role=\"grid\"]")?.getAttribute("aria-rowcount")).toBe("40")
    flat.unmount()

    const grouped = renderGroups(copyGroupRows())
    expect(grouped.container.querySelector("[role=\"grid\"]")?.getAttribute("aria-rowcount")).toBe("-1")
  })

  describe.each(["normal", "dense", "compact"] as const)("in the %s row style", (viewMode) => {
    beforeEach(() => {
      localStorage.setItem("qui-torrent-desktop-view-mode", viewMode)
    })

    it("shows a collapsed group as one row with a pill that counts the hidden copies", () => {
      const { container } = renderGroups(copyGroupRows())

      expect(container.textContent).toContain("Delta Release")
      expect(container.textContent).toContain("Echo Release")
      expect(container.textContent).not.toContain("Delta Release copy C")
      const [pill, ...others] = pills(container)
      expect(others).toEqual([])
      expect(pill.getAttribute("aria-expanded")).toBe("false")
      expect(pill.getAttribute("aria-label")).toBe("copyGroups.copies {\"count\":2,\"name\":\"Delta Release\"}")
      expect(pill.textContent).toContain("copyGroups.badge {\"hidden\":2}")
      expect(rowOf(container, "Delta Release").contains(pill)).toBe(true)
    })

    it("opens and closes the group from the pill without a change to the ticks or the details panel", () => {
      const onTorrentSelect = vi.fn()
      const { container } = renderGroups(copyGroupRows(), { onTorrentSelect })
      fireEvent.click(within(container).getByText("Echo Release"), { ctrlKey: true })
      expect(isRowChecked(container, "Echo Release")).toBe(true)

      fireEvent.click(pills(container)[0])

      expect(container.textContent).toContain("Delta Release copy B")
      expect(container.textContent).toContain("Delta Release copy C")
      expect(pills(container).map(c => c.getAttribute("aria-expanded"))).toEqual(["true"])
      expect(isRowChecked(container, "Delta Release")).toBe(false)
      expect(isRowChecked(container, "Echo Release")).toBe(true)

      fireEvent.click(pills(container)[0])

      expect(container.textContent).not.toContain("Delta Release copy C")
      expect(isRowChecked(container, "Echo Release")).toBe(true)
      expect(onTorrentSelect).not.toHaveBeenCalled()
    })

    it("shows the warning pill when a hidden copy changes to an error, and a plain pill when the group is open", () => {
      const rows = copyGroupRows()
      const view = renderGroups(rows)
      expect(warnings(view.container).length).toBe(0)

      view.showRows([rows[0], rows[1], { ...rows[2], state: "error" }, rows[3]])
      expect(warnings(view.container).length).toBe(1)

      fireEvent.click(pills(view.container)[0])
      expect(warnings(view.container).length).toBe(0)
    })

    it("shows the name of the first-sorted member under a name sort, and the menu and the rename dialog get the Group representative", async () => {
      localStorage.setItem("qui-column-sorting:1", JSON.stringify([{ id: "name", desc: false }]))
      const rows = copyGroupRows({ sorted: { name: "Alpha Copy Of Delta" } })
      const onTorrentSelect = vi.fn()
      const view = renderGroups(rows, { onTorrentSelect })

      expect(view.container.textContent).toContain("Alpha Copy Of Delta")
      expect(view.container.textContent).not.toContain("Delta Release")

      fireEvent.contextMenu(within(view.container).getByText("Alpha Copy Of Delta"))
      fireEvent.click(await view.findByRole("menuitem", { name: "contextMenu.viewDetails" }))
      expect(onTorrentSelect).toHaveBeenLastCalledWith(rows[0])

      fireEvent.contextMenu(within(view.container).getByText("Alpha Copy Of Delta"))
      act(() => bulkPick("torrent.rename"))

      const input = await view.findByDisplayValue("Delta Release")
      expect((input as HTMLInputElement).value).toBe("Delta Release")
    })
  })

  describe.each(["normal", "dense"] as const)("in the %s row style", (viewMode) => {
    beforeEach(() => {
      localStorage.setItem("qui-torrent-desktop-view-mode", viewMode)
    })

    it("shows the Added value of the first-sorted member on a collapsed row with no sort set by the user", () => {
      const { container } = renderGroups(copyGroupRows())
      const collapsedAdded = cellOf(rowOf(container, "Delta Release"), "added_on").textContent

      fireEvent.click(pills(container)[0])

      expect(collapsedAdded).toBe(cellOf(rowOf(container, "Delta Release copy B"), "added_on").textContent)
      expect(collapsedAdded).not.toBe(cellOf(rowOf(container, "Delta Release"), "added_on").textContent)
    })

    it("updates the sorted value of a collapsed row when its hidden first-sorted copy changes", () => {
      const rows = copyGroupRows()
      const view = renderGroups(rows)
      const before = cellOf(rowOf(view.container, "Delta Release"), "added_on").textContent

      view.showRows([rows[0], { ...rows[1], added_on: 1_760_000_000 }, rows[2], rows[3]])

      expect(cellOf(rowOf(view.container, "Delta Release"), "added_on").textContent).not.toBe(before)
    })

    it("puts a working pill next to the checkbox when the Name column is hidden", () => {
      localStorage.setItem("qui-column-visibility:1", JSON.stringify({ name: false }))
      const { container } = renderGroups(copyGroupRows())
      const selectCells = () => container.querySelectorAll("[data-torrent-column-measure=\"select\"]")
      const collapsedRows = selectCells().length

      const pill = selectCells()[0].querySelector("button[aria-label^=\"copyGroups.\"]") as HTMLButtonElement
      expect(pill).not.toBeNull()
      fireEvent.click(pill)

      expect(selectCells().length).toBe(collapsedRows + 2)
    })
  })

  it("keeps the Stacked row on the representative values when the sorted column is not one it shows", () => {
    localStorage.setItem("qui-torrent-desktop-view-mode", "compact")
    const { container } = renderGroups(copyGroupRows({ sorted: { name: "Alpha Copy Of Delta" } }))

    expect(container.textContent).toContain("Delta Release")
    expect(container.textContent).not.toContain("Alpha Copy Of Delta")
  })

  it("shows the status of the first-sorted copy on a Stacked row under a sort by the status icon column", () => {
    localStorage.setItem("qui-torrent-desktop-view-mode", "compact")
    localStorage.setItem("qui-column-sorting:1", JSON.stringify([{ id: "status_icon", desc: false }]))
    const seeding = renderGroups(copyGroupRows({ sorted: { state: "uploading" } }))
    const seedingText = seeding.container.textContent
    seeding.unmount()

    const { container } = renderGroups(copyGroupRows({ sorted: { state: "pausedUP" } }))

    expect(container.textContent).not.toBe(seedingText)
  })

  it("shows no tooltip on the pill on a device that can hover", () => {
    window.matchMedia = ((query: string) => ({
      matches: query === "(hover: hover)",
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia
    try {
      const { container, queryByRole } = renderGroups(copyGroupRows())

      fireEvent.keyDown(pills(container)[0], { key: "Tab" })
      act(() => pills(container)[0].focus())

      expect(pills(container)[0].getAttribute("aria-label")).toContain("copyGroups.copies {\"count\":2,\"name\":\"Delta Release\"}")
      expect(queryByRole("tooltip")).toBeNull()
    } finally {
      delete (window as { matchMedia?: unknown }).matchMedia
    }
  })

  it("names the torrent that a Stacked row shows in incognito mode under a name sort", () => {
    localStorage.setItem("qui-torrent-desktop-view-mode", "compact")
    localStorage.setItem("qui-incognito-mode", "true")
    localStorage.setItem("qui-column-sorting:1", JSON.stringify([{ id: "name", desc: false }]))
    const { container } = renderGroups(copyGroupRows({ sorted: { name: "Alpha Copy Of Delta" } }))

    const pill = pills(container)[0]
    const shownName = pill.closest("div.cursor-pointer")?.querySelector("h3")?.textContent

    expect(shownName).toBeTruthy()
    expect(pill.getAttribute("aria-label")).toContain(JSON.stringify({ name: shownName }).slice(1, -1))
  })

  describe("selection", () => {
    const actionTargetOf = () => publishedTarget!
    const headerCheckbox = (container: HTMLElement) => container.querySelector("[role=\"checkbox\"]") as HTMLElement
    const pillText = (container: HTMLElement) => pills(container)[0].textContent

    it("ticks only the collapsed row, and a bulk pause reaches only that torrent", async () => {
      const { container, findByRole } = renderGroups(copyGroupRows())
      fireEvent.click(within(container).getByText("Delta Release"), { ctrlKey: true })

      expect(await pauseFromMenu(container, "Delta Release", findByRole)).toEqual(["hash-top"])
    })

    it("acts on only the collapsed row from a right-click outside the selection", async () => {
      const { container, findByRole } = renderGroups(copyGroupRows())
      fireEvent.click(within(container).getByText("Echo Release"))

      expect(await pauseFromMenu(container, "Delta Release", findByRole)).toEqual(["hash-top"])
    })

    it("Shift-selects across a collapsed group only the visible rows", async () => {
      const rows = [makeTorrent({ hash: "hash-first", name: "Alpha Release" }), ...copyGroupRows()]
      const { container, findByRole } = renderGroups(rows)
      fireEvent.click(within(container).getByText("Alpha Release"))
      fireEvent.click(within(container).getByText("Echo Release"), { shiftKey: true })

      expect(await pauseFromMenu(container, "Echo Release", findByRole)).toEqual(["hash-first", "hash-top", "hash-plain"])
    })

    it("starts a Shift-select at the clicked row after a group opens", () => {
      const { container } = renderGroups(copyGroupRows())
      fireEvent.click(within(container).getByText("Echo Release"))

      fireEvent.click(pills(container)[0])
      fireEvent.click(within(container).getByText("Delta Release"), { shiftKey: true })

      expect(isRowChecked(container, "Delta Release copy B")).toBe(false)
      expect(isRowChecked(container, "Delta Release")).toBe(true)
      expect(isRowChecked(container, "Echo Release")).toBe(true)
    })

    it("checks the header checkbox when every visible row is ticked", () => {
      const { container } = renderGroups(copyGroupRows())
      fireEvent.click(within(container).getByText("Delta Release"), { ctrlKey: true })
      fireEvent.click(within(container).getByText("Echo Release"), { ctrlKey: true })

      expect(headerCheckbox(container).getAttribute("aria-checked")).toBe("true")
    })

    it("keeps a tick on a copy that its group hides, and the badge counts it", async () => {
      const { container, findByRole } = renderGroups(copyGroupRows())
      fireEvent.click(pills(container)[0])
      fireEvent.click(within(container).getByText("Delta Release copy C"), { ctrlKey: true })
      expect(pillText(container)).toContain("copyGroups.badge {\"hidden\":2}")

      fireEvent.click(pills(container)[0])

      expect(pillText(container)).toContain("copyGroups.badgeTicked {\"hidden\":2,\"count\":1}")
      expect(pills(container)[0].getAttribute("aria-label")).toContain("copyGroups.hiddenTicked")
      fireEvent.click(within(container).getByText("Echo Release"), { ctrlKey: true })
      expect(await pauseFromMenu(container, "Echo Release", findByRole)).toEqual(["hash-third", "hash-plain"])
    })

    it("counts a tick on a copy that a stream update hides", () => {
      const rows = copyGroupRows()
      const flat = rows.map(({ copy_group: _, ...row }) => row as Torrent)
      const view = renderGroups(flat)
      fireEvent.click(within(view.container).getByText("Delta Release copy B"), { ctrlKey: true })

      view.showRows(rows)

      expect(pillText(view.container)).toContain("copyGroups.badgeTicked {\"hidden\":2,\"count\":1}")
    })

    it("shows no ticks on the badge in Select all mode, and the preview holds the hidden copies", async () => {
      const { container, findByRole } = renderGroups(copyGroupRows())
      fireEvent.click(headerCheckbox(container))

      expect(pillText(container)).toContain("copyGroups.badge {\"hidden\":2}")
      expect(pills(container)[0].getAttribute("aria-label")).not.toContain("hiddenTicked")
      expect(await pauseFromMenu(container, "Echo Release", findByRole)).toBeUndefined()
      expect(actionTargetOf().previewTorrents.map(torrent => torrent.hash)).toEqual(["hash-top", "hash-sorted", "hash-third", "hash-plain"])
    })

    it("sends the same select-all request as the flat list", async () => {
      const selectAllRequest = async (rows: Torrent[]) => {
        const { container, findByRole, unmount } = renderGroups(rows)
        fireEvent.click(headerCheckbox(container))
        await pauseFromMenu(container, "Echo Release", findByRole)
        const target = actionTargetOf()
        unmount()
        vi.mocked(api.bulkAction).mockClear()
        return target.kind === "selectAll" ? target.selectAll : undefined
      }
      const flat = await selectAllRequest(copyGroupRows().map(({ copy_group: _, ...row }) => row as Torrent))

      expect(flat).toBeDefined()
      expect(await selectAllRequest(copyGroupRows())).toEqual(flat)
    })

    it("counts an exclusion on a hidden copy in the select-all size", () => {
      scenario.totalSize = 4_000_000
      const rows = copyGroupRows().map(row => ({ ...row, size: 1_000_000 }))
      const { container } = renderGroups(rows)
      fireEvent.click(headerCheckbox(container))
      fireEvent.click(pills(container)[0])
      fireEvent.click(within(container).getByText("Delta Release copy C"), { ctrlKey: true })

      fireEvent.click(pills(container)[0])

      expect(container.textContent).toContain(formatBytes(3_000_000))
      expect(headerCheckbox(container).getAttribute("aria-checked")).toBe("mixed")
    })

    it("lists a hidden copy after one press of Check in the delete dialog of a collapsed row", async () => {
      vi.mocked(api.getDeleteCrossSeeds).mockResolvedValue({
        matches: [{ ...copyGroupRows()[1], instanceId: 1, instanceName: "qb", matchType: "content_path" } as unknown as LocalCrossSeedMatch],
        uncheckedInstances: [],
      })
      const view = renderGroups(copyGroupRows())
      fireEvent.click(within(view.container).getByText("Delta Release"), { ctrlKey: true })
      fireEvent.contextMenu(within(view.container).getByText("Delta Release"))
      fireEvent.click(await view.findByRole("menuitem", { name: /^contextMenu\.delete/ }))

      fireEvent.click(await view.findByRole("button", { name: "crossSeedWarning.idle.check" }))
      fireEvent.click(await view.findByText("crossSeedWarning.showAffected"))

      expect(vi.mocked(api.getDeleteCrossSeeds).mock.calls).toEqual([[1, { targets: [{ instanceId: 1, hash: "hash-top" }] }, expect.any(AbortSignal)]])
      expect((await view.findAllByText("Delta Release copy B")).length).toBeGreaterThan(0)
    })
  })

  it("shows no warning pill for a problem on the top row itself", () => {
    const { container } = renderGroups(copyGroupRows({ top: { state: "error" } }))
    expect(warnings(container).length).toBe(0)
  })

  it.each([
    [{ third: { state: "error" } }, "error"],
    [{ third: { state: "missingFiles" } }, "missingFiles"],
    [{ third: { tracker_health: "unregistered" } }, "unregistered"],
    [{ third: { tracker_health: "tracker_down" } }, "trackerDown"],
    [{ third: { tracker_health: "tracker_error" } }, "trackerError"],
    [{ third: { state: "stalledUP" } }, undefined],
    [{ sorted: { tracker_health: "tracker_down" }, third: { tracker_health: "unregistered" } }, "unregistered"],
    [{ sorted: { tracker_health: "tracker_down" }, third: { tracker_health: "tracker_error" } }, "trackerError"],
    [{ sorted: { state: "error" }, third: { state: "missingFiles" } }, "missingFiles"],
    [{ third: { state: "error", tracker_health: "tracker_down" } }, "error"],
  ] as const)("names the worst problem of the hidden copies %o: %s", (overrides, expected) => {
    const { container } = renderGroups(copyGroupRows(overrides))
    const labels = Array.from(warnings(container), pill => JSON.parse(pill.getAttribute("aria-label")!.replace("copyGroups.labelWithProblem ", "")).problem)
    expect(labels).toEqual(expected ? [`copyGroups.hiddenProblem.${expected}`] : [])
  })
})

describe("TorrentTableOptimized stream status", () => {
  beforeEach(() => {
    localStorage.clear()
    _resetClientSettingsForTests()
    scenario.isCrossSeedFiltering = false
    scenario.rows = undefined
    scenario.streamError = null
    scenario.streamRetrying = false
  })

  it("shows only the dot once the stream connects past the grace window, and names the dot and the tooltip with the label", async () => {
    vi.useFakeTimers()
    const { getByRole, queryByRole, queryByText, findByRole } = renderTable()

    expect(queryByRole("img", { name: "statusBar.streamStatus.connecting.label" })).toBeNull()
    act(() => vi.advanceTimersByTime(800))
    vi.useRealTimers()

    expect(queryByText("statusBar.streamStatus.connecting.label")).toBeNull()
    const dot = getByRole("img", { name: "statusBar.streamStatus.connecting.label" })

    fireEvent.click(dot)

    const tooltip = await findByRole("tooltip")
    expect(tooltip.textContent).toContain("statusBar.streamStatus.connecting.label")
    expect(tooltip.textContent).toContain("statusBar.streamStatus.connecting.message")
    expect(tooltip.textContent).toContain("statusBar.streamStatus.connecting.secondary")
  })

  it.each([
    ["reconnecting", { streamRetrying: true }, "statusBar.streamStatus.reconnecting.label"],
    ["fallback", { streamError: "stream closed by the server" }, "statusBar.streamStatus.fallback.degraded.label"],
  ] as const)("shows the label next to the dot while the stream is %s", (_phase, stream, label) => {
    Object.assign(scenario, stream)
    const { getByText } = renderTable()

    expect(getByText(label)).toBeTruthy()
  })
})

describe("TorrentTableOptimized while the next page loads", () => {
  const loaded = { totalCount: scenario.totalCount, hasLoadedAll: scenario.hasLoadedAll, isLoadingMore: scenario.isLoadingMore }

  beforeEach(() => {
    localStorage.clear()
    _resetClientSettingsForTests()
    scenario.rows = undefined
    Object.assign(scenario, { totalCount: 500, hasLoadedAll: false, isLoadingMore: true })
  })

  afterEach(() => {
    Object.assign(scenario, loaded)
  })

  it("keeps the count of the loaded torrents in the status bar, with a busy mark", () => {
    const { container } = renderTable()

    const status = within(container).getByText(/statusBar\.torrentsLoaded/)
    expect(status.querySelector("[data-busy-mark]")).not.toBeNull()
  })
})

describe("TorrentTableOptimized Group copies switch", () => {
  beforeEach(() => {
    localStorage.clear()
    _resetClientSettingsForTests()
    scenario.routeSearch = ""
    scenario.isCrossSeedFiltering = false
    scenario.totalCount = torrents.length
    scenario.rows = undefined
    scenario.copyGroupsReady = undefined
    scenario.isDemo = false
  })

  afterEach(() => {
    delete (window as { matchMedia?: unknown }).matchMedia
  })

  describe.each(["normal", "compact"] as const)("in the %s row style", (viewMode) => {
    beforeEach(() => {
      localStorage.setItem("qui-torrent-desktop-view-mode", viewMode)
    })

    it("asks for groups while the switch is on", () => {
      const view = renderTable()
      expect(scenario.listOptions?.groupCopies).toBe(false)
      expect(groupSwitch(view).getAttribute("aria-pressed")).toBe("false")

      fireEvent.click(groupSwitch(view))

      expect(scenario.listOptions?.groupCopies).toBe(true)
      expect(localStorage.getItem(GROUP_COPIES_KEY)).toBe("true")
      expect(groupSwitch(view).getAttribute("aria-pressed")).toBe("true")

      fireEvent.click(groupSwitch(view))

      expect(scenario.listOptions?.groupCopies).toBe(false)
      expect(groupSwitch(view).getAttribute("aria-pressed")).toBe("false")
    })
  })

  it("starts the loaded rows again at the first rows on a press of the switch", () => {
    scenario.rows = Array.from({ length: 300 }, (_, i) => makeTorrent({ hash: `hash-${i}`, name: `Release ${i}` }))
    scenario.totalCount = 300
    const view = renderTable()
    act(() => controller.current?.reportNearEnd())
    expect(controller.current?.loadedRows).toBe(200)

    fireEvent.click(groupSwitch(view))

    expect(controller.current?.loadedRows).toBe(100)
  })

  it.each([
    [false, true],
    [undefined, false],
  ] as const)("with a ready field of %s, shows the Grouping hint: %s", (ready, shown) => {
    localStorage.setItem(GROUP_COPIES_KEY, "true")
    scenario.copyGroupsReady = ready
    const { container } = renderTable()
    expect(container.textContent?.includes("copyGroups.grouping")).toBe(shown)
  })

  it("asks for groups and shows the switch on a phone", () => {
    window.matchMedia = ((query: string) => ({
      matches: query === MOBILE_QUERY,
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia
    localStorage.setItem(GROUP_COPIES_KEY, "true")
    const view = renderTable()

    expect(scenario.listOptions?.groupCopies).toBe(true)
    expect(groupSwitch(view).getAttribute("aria-pressed")).toBe("true")
  })

  it("asks for no groups and shows no switch in the demo", () => {
    scenario.isDemo = true
    localStorage.setItem(GROUP_COPIES_KEY, "true")
    const view = renderTable()

    expect(scenario.listOptions?.groupCopies).toBe(false)
    expect(view.queryByRole("button", { name: "copyGroups.groupCopies" })).toBeNull()
  })
})

describe("TorrentTableOptimized open context menu live updates", () => {
  beforeEach(() => {
    localStorage.clear()
    _resetClientSettingsForTests()
    scenario.routeSearch = ""
    scenario.isCrossSeedFiltering = false
    scenario.totalCount = 1
    scenario.copyGroupsReady = undefined
    scenario.isDemo = false
  })

  afterEach(() => {
    scenario.rows = undefined
    scenario.totalCount = torrents.length
  })

  it("enables manual cross-seed when the target torrent finishes downloading while the menu is open", async () => {
    const hash = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    const downloading = makeTorrent({ hash, name: "Alpha Release", state: "downloading", progress: 0.9 })
    const completed = makeTorrent({ hash, name: "Alpha Release", state: "uploading", progress: 1 })
    scenario.rows = [downloading]
    const onManualCrossSeed = vi.fn()
    const filters = makeFilters()

    const { container, rerender, findByRole } = renderTable({ filters, onManualCrossSeed })

    fireEvent.contextMenu(within(container).getByText("Alpha Release"))
    const crossSeedTrigger = await findByRole("menuitem", { name: "contextMenu.crossSeed" })
    fireEvent.keyDown(crossSeedTrigger, { key: "ArrowRight" })

    const incompleteItem = await findByRole("menuitem", { name: "contextMenu.manualCrossSeedIncomplete" })
    expect(incompleteItem.getAttribute("aria-disabled")).toBe("true")

    scenario.rows = [completed]
    rerender(<TorrentTableOptimized instanceId={1} filters={makeFilters()} onManualCrossSeed={onManualCrossSeed} />)

    const completeItem = await findByRole("menuitem", { name: "contextMenu.manualCrossSeed" })
    expect(completeItem.getAttribute("aria-disabled")).not.toBe("true")
    fireEvent.click(completeItem)
    expect(onManualCrossSeed).toHaveBeenCalledWith(completed)
  })
})

describe("TorrentTableOptimized long-press context menu", () => {
  beforeEach(() => {
    localStorage.clear()
    _resetClientSettingsForTests()
    scenario.routeSearch = ""
    scenario.isCrossSeedFiltering = false
    scenario.rows = undefined
    scenario.totalCount = torrents.length
    scenario.copyGroupsReady = undefined
    scenario.isDemo = false
  })

  afterEach(() => {
    vi.useRealTimers()
    scenario.rows = undefined
    scenario.totalCount = torrents.length
  })

  it.each([
    ["touch", "normal"],
    ["touch", "compact"],
  ] as const)("opens the context menu and selects the target row on %s long press in %s view", async (pointerType, viewMode) => {
    localStorage.setItem(TORRENT_VIEW_MODE_KEYS.desktop, viewMode)
    vi.useFakeTimers()
    const { container, getByRole, queryByRole } = renderTable()

    fireEvent.pointerDown(within(container).getByText("Bravo Release"), {
      pointerType,
      clientX: 120,
      clientY: 60,
    })

    act(() => {
      vi.advanceTimersByTime(699)
    })
    expect(queryByRole("menuitem", { name: /^contextMenu\.pause/ })).toBeNull()
    expect(isRowChecked(container, "Bravo Release")).toBe(false)

    act(() => {
      vi.advanceTimersByTime(1)
    })
    vi.useRealTimers()

    const pauseItem = getByRole("menuitem", { name: /^contextMenu\.pause/ })
    expect(isRowChecked(container, "Bravo Release")).toBe(true)
    expect(checkedRows(container)).toEqual(["Bravo Release"])

    fireEvent.click(pauseItem)
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalled())
    const [, body] = vi.mocked(api.bulkAction).mock.calls[0]
    expect(body.hashes).toEqual(["hash-bbb"])
  })

  it("preserves an existing multi-selection when long-pressing an already selected row", async () => {
    vi.useFakeTimers()
    const { container, getByRole } = renderTable()

    fireEvent.click(within(container).getByText("Alpha Release"))
    fireEvent.click(within(container).getByText("Bravo Release"), { ctrlKey: true })
    expect(checkedRows(container)).toEqual(["Alpha Release", "Bravo Release"])

    fireEvent.pointerDown(within(container).getByText("Bravo Release"), {
      pointerType: "touch",
      clientX: 120,
      clientY: 60,
    })
    act(() => {
      vi.advanceTimersByTime(700)
    })
    vi.useRealTimers()

    const pauseItem = getByRole("menuitem", { name: "contextMenu.pause (2)" })
    expect(checkedRows(container)).toEqual(["Alpha Release", "Bravo Release"])

    fireEvent.click(pauseItem)
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalled())
    const [, body] = vi.mocked(api.bulkAction).mock.calls[0]
    expect(body.hashes).toEqual(["hash-aaa", "hash-bbb"])
  })

  it("does not open a stale row menu after a cancelled touch press or on empty space", () => {
    vi.useFakeTimers()
    const { container, queryByRole } = renderTable()
    const rowText = within(container).getByText("Alpha Release")
    const trigger = container.querySelector("[data-slot=\"context-menu-trigger\"]")
    expect(trigger).not.toBeNull()

    fireEvent.pointerDown(rowText, { pointerType: "touch", clientX: 100, clientY: 20 })
    fireEvent.pointerMove(rowText, { pointerType: "touch", clientX: 100, clientY: 60 })
    act(() => {
      vi.advanceTimersByTime(700)
    })
    expect(queryByRole("menuitem", { name: "contextMenu.viewDetails" })).toBeNull()
    expect(checkedRows(container)).toEqual([])

    fireEvent.pointerDown(rowText, { pointerType: "touch", clientX: 100, clientY: 20 })
    fireEvent.pointerDown(trigger!, { pointerType: "touch", clientX: 100, clientY: 300 })
    act(() => {
      vi.advanceTimersByTime(700)
    })
    expect(queryByRole("menuitem", { name: "contextMenu.viewDetails" })).toBeNull()
    expect(checkedRows(container)).toEqual([])

    fireEvent.pointerDown(rowText, { pointerType: "touch", clientX: 100, clientY: 20 })
    fireEvent.contextMenu(trigger!)
    expect(queryByRole("menuitem", { name: "contextMenu.viewDetails" })).toBeNull()
    expect(checkedRows(container)).toEqual([])
  })

  it("drops a ticked torrent from the selection when it leaves the live list, and keeps it when pages remain unloaded", async () => {
    const filters = makeFilters()
    scenario.hasLoadedAll = true
    const view = renderTable({ filters })
    fireEvent.click(within(view.container).getByText("Alpha Release"))
    fireEvent.click(within(view.container).getByText("Bravo Release"), { ctrlKey: true })
    await waitFor(() => expect(publishedTarget?.count).toBe(2))

    scenario.rows = [torrents[1], torrents[2]]
    scenario.totalCount = 2
    view.rerender(<TorrentTableOptimized instanceId={1} filters={filters} />)
    await waitFor(() => expect(publishedTarget).toMatchObject({ kind: "ticks", count: 1, hashes: ["hash-bbb"] }))

    scenario.hasLoadedAll = false
    scenario.totalCount = 500
    scenario.rows = [torrents[2]]
    view.rerender(<TorrentTableOptimized instanceId={1} filters={filters} />)
    await waitFor(() => expect(publishedTarget).toMatchObject({ kind: "ticks", count: 1, hashes: ["hash-bbb"] }))
  })
})
