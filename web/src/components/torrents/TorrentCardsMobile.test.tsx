/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TorrentCardsMobile } from "@/components/torrents/TorrentCardsMobile"
import { TooltipProvider } from "@/components/ui/tooltip"
import { MobileScrollProvider } from "@/contexts/MobileScrollContext"
import { canRunBulkAction } from "@/components/torrents/bulk-actions/bulk-action-availability"
import { BulkActionsContext } from "@/components/torrents/bulk-actions/bulk-actions-context"
import { TorrentSelectionProvider, useTorrentSelectionSummary } from "@/contexts/TorrentSelectionContext"
import "@/i18n"
import type { BulkActionCanRun, BulkActionPick } from "@/lib/bulk-actions"
import { makeFilters } from "@/test/mockFilters"
import { makeTorrent } from "@/test/mockTorrent"
import {
  _resetClientSettingsForTests,
  createDisplayProfile,
  getDisplayProfiles,
  markClientSettingsUnavailable,
  pickDisplayProfile
} from "@/lib/client-settings"
import { DEFAULT_DISPLAY_PROFILE_ID } from "@/lib/display-profiles"
import { formatSpeedWithUnit } from "@/lib/speedUnits"
import { formatBytes } from "@/lib/utils"
import type { ActionTarget } from "@/lib/torrent-selection"
import type { Torrent, TorrentFilters } from "@/types"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { useMemo, useRef, type ComponentProps, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"


const scenario = vi.hoisted(() => ({
  rows: [] as Torrent[],
  totalCount: 0,
  hasLoadedAll: true,
  copyGroupsReady: undefined as boolean | undefined,
  listOptions: undefined as { groupCopies?: boolean } | undefined,
  isDemo: false,
  showsPreviousScope: false,
  isLoading: false,
  isLoadingMore: false,
}))
const controller = vi.hoisted(() => ({ current: undefined as undefined | { loadedRows: number; reportNearEnd: () => void } }))
const virtualizerHook = vi.hoisted(() => ({
  onChange: undefined as undefined | ((instance: {
    isScrolling: boolean
    scrollOffset: number
    range: { startIndex: number; endIndex: number } | null
    getVirtualItems: () => { index: number; key: number; start: number; size: number }[]
    getTotalSize: () => number
  }, sync: boolean) => void),
  estimateSize: undefined as undefined | (() => number),
  measure: undefined as undefined | ReturnType<typeof vi.fn>,
}))

vi.mock("react-i18next", async (importOriginal) => {
  const translation = {
    t: (key: string | string[], options?: Record<string, unknown>) =>
      typeof key === "string" && /^(copyGroups\.|statusBar\.|mobileCards\.added$|scheduledDelete\.seedingLeft$)/.test(key) && options ? `${key} ${JSON.stringify(options)}` : key,
    i18n: { resolvedLanguage: "en", language: "en" },
  }
  return {
    ...(await importOriginal<typeof import("react-i18next")>()),
    useTranslation: () => translation,
  }
})

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const search = {}
  const navigate = vi.fn()
  return {
    ...(await importOriginal<typeof import("@tanstack/react-router")>()),
    useSearch: () => search,
    useNavigate: () => navigate,
    Link: ({ to, search, children, ...props }: { to: string; search?: Record<string, string>; children: ReactNode }) => (
      <a href={`${to}?${new URLSearchParams(search)}`} {...props}>{children}</a>
    ),
  }
})

vi.mock("@/contexts/SyncStreamContext", async (importOriginal) => {
  const streamState = { connected: false, error: null, lastMeta: undefined, retrying: false, nextRetryAt: undefined, retryAttempt: 0 }
  return {
    ...(await importOriginal<typeof import("@/contexts/SyncStreamContext")>()),
    useSyncStream: () => streamState,
  }
})

vi.mock("@tanstack/react-virtual", () => {
  let count = 0
  let items: { index: number; key: number; start: number; size: number }[] = []
  const virtualizer = {
    getVirtualItems: () => items,
    getTotalSize: () => count * (virtualizerHook.estimateSize?.() ?? 86),
    measure: vi.fn(),
    scrollToOffset: vi.fn(),
  }
  virtualizerHook.measure = virtualizer.measure
  return {
    useVirtualizer: (options: {
      count: number
      estimateSize?: () => number
      onChange?: typeof virtualizerHook.onChange
    }) => {
      virtualizerHook.onChange = options.onChange
      virtualizerHook.estimateSize = options.estimateSize
      if (options.count !== count) {
        count = options.count
        items = Array.from({ length: count }, (_, index) => ({ index, key: index, start: index * 86, size: 86 }))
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
        get torrents() { return scenario.rows },
        get totalCount() { return scenario.totalCount },
        stats: { totalSize: 0 },
        counts: { status: {}, categories: {}, tags: {}, trackers: {} },
        categories: {},
        tags: [] as string[],
        trackerHealthSupported: false,
        useSubcategories: false,
        get isLoading() { return scenario.isLoading },
        get showsPreviousScope() { return scenario.showsPreviousScope },
        get isLoadingMore() { return scenario.isLoadingMore },
        get hasLoadedAll() { return scenario.hasLoadedAll },
        loadMore: vi.fn(),
        get copyGroupsReady() { return scenario.copyGroupsReady },
        isCrossInstanceEndpoint: false,
      }
      return result
    },
  }
})

const picks: Array<{ pick: BulkActionPick; target?: ActionTarget }> = []
let publishedSwitching: boolean | undefined

function BulkActionSpy({ children }: { children: ReactNode }) {
  const published = useTorrentSelectionSummary()
  publishedSwitching = published?.listFacts.isSwitching
  const publishedRef = useRef(published)
  publishedRef.current = published
  const publishedSwitchingValue = published?.listFacts.isSwitching ?? false
  const publishedCapabilities = published?.listFacts.capabilities
  const publishedInstanceId = published?.instanceId ?? 1
  const value = useMemo(() => ({
    pick: (pick: BulkActionPick) => picks.push({ pick, target: publishedRef.current?.actionTarget }),
    warm: () => {},
    canRun: ((id, target) => canRunBulkAction(id, target, {
      instanceId: publishedInstanceId,
      isSwitching: publishedSwitchingValue,
      capabilitiesByInstance: publishedCapabilities ? { [publishedInstanceId]: publishedCapabilities } : undefined,
      pending: { setLocation: false, export: false },
    })) satisfies BulkActionCanRun,
  }), [publishedInstanceId, publishedSwitchingValue, publishedCapabilities])
  return <BulkActionsContext.Provider value={value}>{children}</BulkActionsContext.Provider>
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.useRealTimers()
})

const GROUP_COPIES_KEY = "qui-group-copies"
const VIEW_MODE_KEY = "qui-torrent-mobile-view-mode"
const SORT_KEY = "qui:torrent-mobile-sort:1"
const DATE_TIME_KEY = "qui-datetime-preferences"
const CARD_SIZES = ["normal", "compact", "ultra-compact"] as const

function copyGroupRows(overrides: { top?: Partial<Torrent>; sorted?: Partial<Torrent>; third?: Partial<Torrent> } = {}) {
  return [
    makeTorrent({ hash: "hash-top", name: "Delta Release", copy_group: { id: "g1", first_sorted: { instance_id: 1, hash: "hash-sorted" } }, ...overrides.top }),
    makeTorrent({ hash: "hash-sorted", name: "Delta Release copy B", copy_group: { id: "g1" }, ...overrides.sorted }),
    makeTorrent({ hash: "hash-third", name: "Delta Release copy C", copy_group: { id: "g1" }, ...overrides.third }),
    makeTorrent({ hash: "hash-plain", name: "Echo Release" }),
  ]
}

function flatRows(count: number) {
  return Array.from({ length: count }, (_, i) => makeTorrent({ hash: `hash-${i}`, name: `Release ${i}` }))
}

type CardsProps = Partial<ComponentProps<typeof TorrentCardsMobile>>

function renderCards(rows: Torrent[], props: CardsProps = {}) {
  scenario.rows = rows
  scenario.totalCount ||= rows.length
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <MobileScrollProvider>
        <TorrentSelectionProvider>
          <BulkActionSpy>
            <TooltipProvider>{children}</TooltipProvider>
          </BulkActionSpy>
        </TorrentSelectionProvider>
      </MobileScrollProvider>
    </QueryClientProvider>
  )
  const filters: TorrentFilters = props.filters ?? makeFilters()
  const view = render(<TorrentCardsMobile instanceId={1} {...props} filters={filters} />, { wrapper })
  return {
    ...view,
    showRows(next: Torrent[]) {
      scenario.rows = next
      view.rerender(<TorrentCardsMobile instanceId={1} {...props} filters={filters} onFilteredDataUpdate={vi.fn()} />)
    },
  }
}

function renderGroups(rows: Torrent[] = copyGroupRows(), props: CardsProps = {}) {
  localStorage.setItem(GROUP_COPIES_KEY, "true")
  scenario.copyGroupsReady = true
  return renderCards(rows, props)
}

const cardNames = (container: HTMLElement) => Array.from(container.querySelectorAll("h3"), name => name.textContent)
const cardOf = (container: HTMLElement, name: string) => within(container).getByText(name)
const pills = (container: HTMLElement) => Array.from(container.querySelectorAll<HTMLButtonElement>("button[aria-label^=\"copyGroups.\"]"))
const warnings = (container: HTMLElement) => container.querySelectorAll("button[aria-label^=\"copyGroups.labelWithProblem\"]")
const tickedCards = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("[role=\"checkbox\"][aria-checked=\"true\"]"), box => box.closest(".cursor-pointer")?.querySelector("h3")?.textContent)

async function sortMenuItem(view: ReturnType<typeof render>, role: "menuitem" | "menuitemcheckbox", name: string | RegExp) {
  if (!view.queryByRole("menu")) {
    fireEvent.pointerDown(view.getByRole("button", { name: /^mobileCards\.sort:/ }), { button: 0, ctrlKey: false })
  }
  return view.findByRole(role, { name })
}

function longPress(card: HTMLElement) {
  vi.useFakeTimers()
  fireEvent.touchStart(card, { touches: [{ clientX: 10, clientY: 10 }] })
  act(() => { vi.advanceTimersByTime(600) })
  fireEvent.touchEnd(card)
  vi.useRealTimers()
}

beforeEach(() => {
  localStorage.clear()
  scenario.rows = []
  scenario.totalCount = 0
  scenario.hasLoadedAll = true
  scenario.copyGroupsReady = undefined
  scenario.listOptions = undefined
  scenario.isDemo = false
  scenario.showsPreviousScope = false
  scenario.isLoading = false
  scenario.isLoadingMore = false
  publishedSwitching = undefined
  picks.length = 0
})

describe("TorrentCardsMobile Add torrent dialog", () => {
  it("opens again on the tab that it showed when it closed", async () => {
    const view = renderCards(flatRows(1), { addTorrentModalOpen: true, onAddTorrentModalChange: vi.fn() })
    fireEvent.mouseDown(await screen.findByRole("tab", { name: /addTorrentDialog\.url/ }))
    await waitFor(() => expect(screen.getByRole("tab", { name: /addTorrentDialog\.url/ }).getAttribute("aria-selected")).toBe("true"))

    view.rerender(<TorrentCardsMobile instanceId={1} addTorrentModalOpen={false} onAddTorrentModalChange={vi.fn()} filters={makeFilters()} />)
    await waitFor(() => expect(screen.queryByRole("tab", { name: /addTorrentDialog\.url/ })).toBeNull())
    view.rerender(<TorrentCardsMobile instanceId={1} addTorrentModalOpen onAddTorrentModalChange={vi.fn()} filters={makeFilters()} />)

    expect((await screen.findByRole("tab", { name: /addTorrentDialog\.url/ })).getAttribute("aria-selected")).toBe("true")
  })
})

describe("TorrentCardsMobile Group copies switch", () => {
  it("holds the switch in the sort menu and asks for groups while it is on", async () => {
    const view = renderCards(flatRows(3))
    const groupSwitch = () => sortMenuItem(view, "menuitemcheckbox", "copyGroups.groupCopies")
    expect(scenario.listOptions?.groupCopies).toBe(false)
    expect((await groupSwitch()).getAttribute("aria-checked")).toBe("false")

    fireEvent.click(await groupSwitch())

    expect(scenario.listOptions?.groupCopies).toBe(true)
    expect(localStorage.getItem(GROUP_COPIES_KEY)).toBe("true")
    expect((await groupSwitch()).getAttribute("aria-checked")).toBe("true")

    fireEvent.click(await groupSwitch())

    expect(scenario.listOptions?.groupCopies).toBe(false)
  })

  it("asks for no groups in Filter Cross-Seeds", () => {
    localStorage.setItem(GROUP_COPIES_KEY, "true")
    renderCards(flatRows(3), { filters: makeFilters({ expr: "Hash == \"hash-0\" || Hash == \"hash-1\"" }) })

    expect(scenario.listOptions?.groupCopies).toBe(false)
  })

  it("asks for no groups and shows no switch in the demo", async () => {
    scenario.isDemo = true
    localStorage.setItem(GROUP_COPIES_KEY, "true")
    const view = renderCards(flatRows(3))

    fireEvent.pointerDown(view.getByRole("button", { name: /^mobileCards\.sort:/ }), { button: 0, ctrlKey: false })
    await view.findByRole("menu")

    expect(scenario.listOptions?.groupCopies).toBe(false)
    expect(view.queryByRole("menuitemcheckbox", { name: "copyGroups.groupCopies" })).toBeNull()
  })

  it("starts the load-more window again at the first rows on a tap on the switch", async () => {
    const view = renderCards(flatRows(300))
    act(() => controller.current?.reportNearEnd())
    expect(controller.current?.loadedRows).toBe(200)

    fireEvent.click(await sortMenuItem(view, "menuitemcheckbox", "copyGroups.groupCopies"))

    expect(controller.current?.loadedRows).toBe(100)
  })
})

describe("TorrentCardsMobile Copy groups", () => {
  describe.each(CARD_SIZES)("in the %s card size", (size) => {
    beforeEach(() => {
      localStorage.setItem(VIEW_MODE_KEY, size)
    })

    it("shows a closed group as one card with a pill that counts the hidden copies, and the next torrent on the card after it", () => {
      const { container } = renderGroups()

      expect(cardNames(container)).toEqual(["Delta Release", "Echo Release"])
      const [pill, ...others] = pills(container)
      expect(others).toEqual([])
      expect(pill.getAttribute("aria-expanded")).toBe("false")
      expect(pill.getAttribute("aria-label")).toBe("copyGroups.copies {\"count\":2,\"name\":\"Delta Release\"}")
      expect(pill.textContent).toContain("copyGroups.badge {\"hidden\":2}")
      expect(cardOf(container, "Delta Release").closest(".cursor-pointer")?.contains(pill)).toBe(true)
    })

    it("opens and closes the group from the pill, with no tick and no details panel", () => {
      const onTorrentSelect = vi.fn()
      const { container } = renderGroups(copyGroupRows(), { onTorrentSelect })

      fireEvent.click(pills(container)[0])

      expect(cardNames(container)).toEqual(["Delta Release", "Delta Release copy B", "Delta Release copy C", "Echo Release"])
      expect(pills(container).map(pill => pill.getAttribute("aria-expanded"))).toEqual(["true"])

      fireEvent.click(pills(container)[0])

      expect(cardNames(container)).toEqual(["Delta Release", "Echo Release"])
      expect(container.querySelector("[role=\"checkbox\"]")).toBeNull()
      expect(onTorrentSelect).not.toHaveBeenCalled()
    })
  })

  it("shows the warning pill when a hidden copy changes to an error, and none for a problem on the top row", () => {
    const rows = copyGroupRows({ top: { state: "error" } })
    const view = renderGroups(rows)
    expect(warnings(view.container).length).toBe(0)

    view.showRows([rows[0], rows[1], { ...rows[2], state: "missingFiles" }, rows[3]])

    expect(warnings(view.container).length).toBe(1)
  })

  it("shows the sorted value of the first-sorted member on the card of a closed group, and a tap gives the Group representative to the details", () => {
    localStorage.setItem(SORT_KEY, JSON.stringify({ field: "name", order: "asc" }))
    const rows = copyGroupRows({ sorted: { name: "Alpha Copy Of Delta" } })
    const onTorrentSelect = vi.fn()
    const { container } = renderGroups(rows, { onTorrentSelect })

    expect(cardNames(container)).toEqual(["Alpha Copy Of Delta", "Echo Release"])

    fireEvent.click(cardOf(container, "Alpha Copy Of Delta"))

    expect(onTorrentSelect).toHaveBeenCalledExactlyOnceWith(rows[0])
  })

  describe("selection", () => {
    const pausedHashes = (view: ReturnType<typeof render>) => {
      fireEvent.click(view.getByRole("button", { name: "managementBar.pause" }))
      expect(picks.map(({ pick }) => pick)).toEqual(["torrent.pause"])
      const target = picks[0].target
      return target?.kind === "ticks" ? target.hashes : undefined
    }

    it("selects one torrent on a long press on the card of a closed group, and a bulk pause reaches only that torrent", () => {
      const view = renderGroups()

      longPress(cardOf(view.container, "Delta Release"))

      expect(tickedCards(view.container)).toEqual(["Delta Release"])
      expect(pausedHashes(view)).toEqual(["hash-top"])
    })

    it("starts no selection on a long press on the pill", () => {
      const { container } = renderGroups()

      longPress(pills(container)[0])

      expect(container.querySelector("[role=\"checkbox\"]")).toBeNull()
    })

    it("keeps a tick on a copy when its group closes, and the pill counts it", () => {
      const view = renderGroups()
      const { container } = view
      longPress(cardOf(container, "Echo Release"))
      fireEvent.click(pills(container)[0])
      fireEvent.click(cardOf(container, "Delta Release copy C"))
      expect(pills(container)[0].textContent).toContain("copyGroups.badge {\"hidden\":2}")

      fireEvent.click(pills(container)[0])

      expect(tickedCards(container)).toEqual(["Echo Release"])
      expect(pills(container)[0].textContent).toContain("copyGroups.badgeTicked {\"hidden\":2,\"count\":1}")
      expect(pausedHashes(view)).toEqual(["hash-plain", "hash-third"])
    })

    it("takes no Select all and offers no Load More while the cards of the previous filter show", () => {
      scenario.hasLoadedAll = false
      const view = renderCards(flatRows(3))
      expect(view.queryByRole("button", { name: "mobileCards.loadMore" })).not.toBeNull()
      longPress(cardOf(view.container, "Release 0"))
      scenario.showsPreviousScope = true
      view.showRows(flatRows(3))

      fireEvent.click(view.getByRole("button", { name: "detailsPanel.selectAll" }))

      expect(view.queryByRole("button", { name: "mobileCards.loadMore" })).toBeNull()
      expect(tickedCards(view.container)).toEqual(["Release 0"])
      expect(pausedHashes(view)).toEqual(["hash-0"])
    })

    it("publishes isSwitching on the cards while an instance or filter switch loads", () => {
      scenario.isLoading = true
      const view = renderCards([])
      expect(publishedSwitching).toBe(true)

      scenario.isLoading = false
      view.showRows(flatRows(2))
      expect(publishedSwitching).toBe(false)

      scenario.showsPreviousScope = true
      view.rerender(<TorrentCardsMobile instanceId={1} filters={makeFilters({ status: ["downloading"] })} />)
      expect(publishedSwitching).toBe(true)

      scenario.showsPreviousScope = false
      view.rerender(<TorrentCardsMobile instanceId={1} filters={makeFilters({ status: ["downloading"] })} />)
      expect(publishedSwitching).toBe(false)
    })

    it("shows no ticks on the pill in Select all mode", () => {
      const view = renderGroups()
      longPress(cardOf(view.container, "Delta Release"))

      fireEvent.click(view.getByRole("button", { name: "detailsPanel.selectAll" }))

      expect(tickedCards(view.container)).toEqual(["Delta Release", "Echo Release"])
      expect(pills(view.container)[0].textContent).toContain("copyGroups.badge {\"hidden\":2}")
      expect(pausedHashes(view)).toBeUndefined()
    })
  })

})

describe("TorrentCardsMobile swipe actions", () => {
  beforeEach(() => {
    Element.prototype.setPointerCapture = vi.fn()
  })

  const swipeLeft = (card: HTMLElement) => {
    const touch = { pointerId: 1, pointerType: "touch", isPrimary: true, clientY: 10 }
    fireEvent.pointerDown(card, { ...touch, clientX: 300 })
    fireEvent.pointerMove(card, { ...touch, clientX: 280 })
    fireEvent.pointerMove(card, { ...touch, clientX: 100 })
    fireEvent.pointerUp(card, { ...touch, clientX: 100 })
  }
  const openCard = (container: HTMLElement) => container.querySelector<HTMLElement>("[data-swipe-open]")
  const tapAction = (container: HTMLElement, name: string) => {
    const action = within(openCard(container)!).getByRole("button", { name })
    fireEvent.pointerDown(action, { pointerId: 2, pointerType: "touch", isPrimary: true })
    fireEvent.pointerUp(action, { pointerId: 2, pointerType: "touch", isPrimary: true })
    fireEvent.click(action)
    const target = picks[0].target
    return target?.kind === "ticks" ? target.hashes : undefined
  }

  it("reaches only the swiped card with Delete, selects nothing, and keeps the card open for the dialog", () => {
    const { container } = renderCards(flatRows(3))

    swipeLeft(cardOf(container, "Release 1"))

    expect(tapAction(container, "managementBar.delete")).toEqual(["hash-1"])
    expect(picks.map(({ pick }) => pick)).toEqual(["torrent.delete"])
    expect(tickedCards(container)).toEqual([])
    expect(openCard(container)?.querySelector("h3")?.textContent).toBe("Release 1")
  })

  it("resumes a stopped torrent, pauses a running one, and closes the card", () => {
    const { container } = renderCards([makeTorrent({ hash: "hash-stopped", name: "Stopped Release", state: "stoppedUP" }), makeTorrent({ hash: "hash-running", name: "Running Release", state: "uploading" })])

    swipeLeft(cardOf(container, "Stopped Release"))
    expect(tapAction(container, "managementBar.resume")).toEqual(["hash-stopped"])
    expect(openCard(container)).toBeNull()

    picks.length = 0
    swipeLeft(cardOf(container, "Running Release"))
    expect(tapAction(container, "managementBar.pause")).toEqual(["hash-running"])
    expect(picks.map(({ pick }) => pick)).toEqual(["torrent.pause"])
  })

  it("closes the open card on a tap on another card, and opens no details", () => {
    const onTorrentSelect = vi.fn()
    const { container } = renderCards(flatRows(3), { onTorrentSelect })
    swipeLeft(cardOf(container, "Release 1"))

    const other = cardOf(container, "Release 2")
    fireEvent.pointerDown(other, { pointerId: 2, pointerType: "touch", isPrimary: true })
    fireEvent.click(other)

    expect(openCard(container)).toBeNull()
    expect(onTorrentSelect).not.toHaveBeenCalled()
  })

  it("ignores a swipe while torrents are selected, also after the selection ends", () => {
    const { container } = renderCards(flatRows(3))
    longPress(cardOf(container, "Release 0"))

    swipeLeft(cardOf(container, "Release 1"))
    fireEvent.click(cardOf(container, "Release 0"))

    expect(tickedCards(container)).toEqual([])
    expect(openCard(container)).toBeNull()
  })
})

describe("TorrentCardsMobile Compact card", () => {
  const ADDED_ON = 1767270600
  const LATER_ADDED_ON = 1767341700
  const NOW = 1767348900
  const GIB = 1024 ** 3

  beforeEach(() => {
    localStorage.setItem(VIEW_MODE_KEY, "compact")
    localStorage.setItem(DATE_TIME_KEY, JSON.stringify({ timezone: "UTC", timeFormat: "24h", dateFormat: "iso" }))
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW * 1000)
  })

  const cardText = (container: HTMLElement, name: string) => cardOf(container, name).closest(".cursor-pointer")?.textContent ?? ""

  it("shows the size and how long ago the torrent was added on a complete idle torrent, and no percent", () => {
    const { container } = renderCards([
      makeTorrent({ name: "Foxtrot Release", progress: 1, size: 2 * GIB, downloaded: 2 * GIB, state: "stalledUP", added_on: ADDED_ON }),
    ])

    const text = cardText(container, "Foxtrot Release")
    expect(text).toContain("mobileCards.added {\"time\":\"21 hours ago\"}")
    expect(text).toContain(formatBytes(2 * GIB))
    expect(text).not.toContain(" / ")
    expect(text).not.toContain("%")
  })

  it("moves the added time of an unchanged idle torrent on while other torrents update", () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval", "setTimeout", "clearTimeout"] })
    vi.setSystemTime(NOW * 1000)
    const idle = makeTorrent({ hash: "a".repeat(40), name: "Foxtrot Release", progress: 1, size: 2 * GIB, downloaded: 2 * GIB, state: "stoppedUP", added_on: ADDED_ON })
    const busy = makeTorrent({ hash: "b".repeat(40), name: "India Release", progress: 0.5, dlspeed: 1024, state: "downloading", added_on: ADDED_ON })
    const view = renderCards([idle, busy])

    act(() => { vi.advanceTimersByTime(2 * 60 * 60 * 1000) })
    virtualizerHook.measure?.mockClear()
    view.showRows([idle, { ...busy, dlspeed: 2048 }])
    act(() => { vi.advanceTimersByTime(200) })

    expect(cardText(view.container, "Foxtrot Release")).toContain("mobileCards.added {\"time\":\"23 hours ago\"}")
    expect(cardText(view.container, "India Release")).toContain(formatSpeedWithUnit(2048, "bytes"))
    expect(virtualizerHook.measure).not.toHaveBeenCalled()
  })

  it("shows the upload speed on a complete seeding torrent, and no percent and no added time", () => {
    const { container } = renderCards([
      makeTorrent({ name: "Hotel Release", progress: 1, size: 2 * GIB, downloaded: 2 * GIB, upspeed: 1024, state: "uploading", added_on: ADDED_ON }),
    ])

    const text = cardText(container, "Hotel Release")
    expect(text).toContain("↑")
    expect(text).not.toContain("%")
    expect(text).not.toContain("mobileCards.added")
  })

  it("shows the downloaded size, the size, and the percent on an incomplete torrent, and no added time", () => {
    const { container } = renderCards([
      makeTorrent({ name: "Golf Release", progress: 0.5, size: 2 * GIB, downloaded: GIB, state: "pausedDL", added_on: ADDED_ON }),
    ])

    const text = cardText(container, "Golf Release")
    expect(text).toContain(`${formatBytes(GIB)} / ${formatBytes(2 * GIB)}`)
    expect(text).toContain("50%")
    expect(text).not.toContain("mobileCards.added")
  })

  it("counts the seeding time left of a closed group from the scheduled torrent itself, not from the first-sorted member", async () => {
    localStorage.setItem(SORT_KEY, JSON.stringify({ field: "seeding_time", order: "asc" }))
    const seeding = { progress: 1, state: "stalledUP" as const }
    const { container } = renderGroups(copyGroupRows({
      top: { ...seeding, seeding_time: 5 * 86400, scheduled_delete: { seeding_time_seconds: 7 * 86400, delete_files: false } },
      sorted: { ...seeding, seeding_time: 86400 },
      third: { ...seeding, seeding_time: 6 * 86400 },
    }))

    const clock = within(container).getByRole("img", { name: "scheduledDelete.mark" })
    fireEvent.pointerDown(clock, { pointerType: "touch" })
    fireEvent(clock, new PointerEvent("click", { bubbles: true, pointerType: "mouse" }))

    expect((await screen.findByRole("tooltip")).textContent).toContain("scheduledDelete.seedingLeft {\"left\":\"2d\"}")
  })

  it("shows the added time of the first-sorted member on the card of a closed group sorted by added time", () => {
    localStorage.setItem(SORT_KEY, JSON.stringify({ field: "added_on", order: "desc" }))
    const complete = { progress: 1, state: "stalledUP" as const }
    const { container } = renderGroups(copyGroupRows({
      top: { ...complete, added_on: ADDED_ON },
      sorted: { ...complete, added_on: LATER_ADDED_ON },
      third: { ...complete, added_on: ADDED_ON },
    }))

    expect(cardText(container, "Delta Release")).toContain("mobileCards.added {\"time\":\"2 hours ago\"}")
  })
})

describe("TorrentCardsMobile count bar", () => {
  beforeEach(() => {
    scenario.hasLoadedAll = false
    scenario.totalCount = 500
  })

  it("counts the torrents in memory on a grouped list, not the cards", () => {
    const { container } = renderGroups()

    expect(container.textContent).toContain("statusBar.torrentsLoaded {\"loaded\":4,\"total\":500}")
  })

  it("counts the torrents in memory on a flat list, not the load-more window", () => {
    const { container } = renderCards(flatRows(150))

    expect(container.textContent).toContain("statusBar.torrentsLoaded {\"loaded\":150,\"total\":500}")
  })

  it("shows the Grouping hint beside the count while the ready field is false", () => {
    localStorage.setItem(GROUP_COPIES_KEY, "true")
    scenario.copyGroupsReady = false
    const { container } = renderCards(flatRows(3))

    expect(container.textContent).toContain("copyGroups.grouping")
    expect(container.textContent).toContain("statusBar.torrentsLoaded {\"loaded\":3,\"total\":500}")
  })

  it("keeps the count and the Load more button while the next page loads", () => {
    scenario.isLoadingMore = true
    const view = renderCards(flatRows(150))

    expect(view.container.textContent).toContain("statusBar.torrentsLoaded {\"loaded\":150,\"total\":500}")
    expect(view.getByRole("button", { name: "mobileCards.loadMore" }).getAttribute("aria-busy")).toBe("true")
  })

  it("shows the count and no hint for a response with no ready field", () => {
    localStorage.setItem(GROUP_COPIES_KEY, "true")
    const { container } = renderCards(flatRows(3))

    expect(container.textContent).not.toContain("copyGroups.grouping")
    expect(container.textContent).toContain("statusBar.torrentsLoaded {\"loaded\":3,\"total\":500}")
  })
})

describe("TorrentCardsMobile Display profile", () => {
  beforeEach(() => {
    _resetClientSettingsForTests()
    markClientSettingsUnavailable()
  })

  it("the sheet takes a pick or a new profile only after the first read of the server ends", async () => {
    const laptop = createDisplayProfile("Laptop")
    pickDisplayProfile(DEFAULT_DISPLAY_PROFILE_ID)
    _resetClientSettingsForTests()
    const view = renderCards(flatRows(3))
    fireEvent.click(await sortMenuItem(view, "menuitem", /^displayProfiles\.menuLabel/))
    const sheet = view.getByRole("dialog", { name: "displayProfiles.menuLabel" })
    const laptopRow = () => within(within(sheet).getByRole("list")).getAllByRole("button")[1]
    const newProfile = () => within(sheet).getByRole("button", { name: "displayProfiles.newProfile" }) as HTMLButtonElement

    fireEvent.click(laptopRow())
    expect(getDisplayProfiles().active.id).toBe(DEFAULT_DISPLAY_PROFILE_ID)
    expect(newProfile().disabled).toBe(true)

    act(() => markClientSettingsUnavailable())

    expect(newProfile().disabled).toBe(false)
    fireEvent.click(laptopRow())
    expect(getDisplayProfiles().active.id).toBe(laptop)
  })

  it("opens the profile list in a sheet from the sort menu, and a tap on a row picks that profile and closes the sheet", async () => {
    const laptop = createDisplayProfile("Laptop")
    pickDisplayProfile(DEFAULT_DISPLAY_PROFILE_ID)
    const view = renderCards(flatRows(3))

    fireEvent.click(await sortMenuItem(view, "menuitem", /^displayProfiles\.menuLabel/))

    const sheet = view.getByRole("dialog", { name: "displayProfiles.menuLabel" })
    const rows = within(within(sheet).getByRole("list")).getAllByRole("button")
    expect(rows.map((row) => row.textContent)).toEqual(["displayProfiles.defaultNamedisplayProfiles.settings.thisBrowser", "Laptop"])

    fireEvent.click(rows[1])

    expect(getDisplayProfiles().active.id).toBe(laptop)
    expect(view.queryByRole("dialog")).toBeNull()
  })

  it("New profile in the sheet closes the sheet and opens the New profile dialog with focus on the name", async () => {
    const view = renderCards(flatRows(3))
    fireEvent.click(await sortMenuItem(view, "menuitem", /^displayProfiles\.menuLabel/))

    fireEvent.click(within(view.getByRole("dialog", { name: "displayProfiles.menuLabel" })).getByRole("button", { name: "displayProfiles.newProfile" }))

    const dialog = await view.findByRole("dialog", { name: "displayProfiles.newDialog.title" })
    expect(view.queryAllByRole("dialog", { hidden: true })).toEqual([dialog])
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole("textbox", { name: "displayProfiles.newDialog.name" })))
  })
})

describe("TorrentCardsMobile Scheduled delete", () => {
  it.each(["normal", "compact", "ultra-compact"])("shows the clock where the helper badge sits, on the card of a scheduled torrent only, in the %s view", (mode) => {
    localStorage.setItem(VIEW_MODE_KEY, mode)
    const view = renderCards([
      makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef0b", name: "Kept Release" }),
      makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef0c", name: "Scheduled Release", scheduled_delete: { seeding_time_seconds: 86400, delete_files: true } }),
    ])

    const clocks = view.getAllByRole("img", { name: "scheduledDelete.mark" })
    expect(clocks).toHaveLength(1)
    expect(clocks[0].closest(".cursor-pointer")?.textContent).toContain("Scheduled Release")
    const name = view.getByRole("heading", { name: "Scheduled Release" })
    expect(name.compareDocumentPosition(clocks[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe("TorrentCardsMobile Transfer and Share", () => {
  const openTransferGroup = (view: ReturnType<typeof render>) => {
    fireEvent.click(view.getByRole("button", { name: "mobileCards.moreActions" }))
    const sheet = within(view.getByRole("dialog"))
    const groupButton = sheet.queryByRole("button", { name: /mobileCards\.actionsSheet\.groups\.transfer/ })
    if (groupButton) {
      fireEvent.click(groupButton)
    }
    return sheet
  }

  it("offers Transfer and Share for one selected torrent, and the pick reaches only that torrent", async () => {
    const view = renderCards(flatRows(3))
    longPress(cardOf(view.container, "Release 1"))

    const sheet = openTransferGroup(view)
    expect(sheet.getByRole("button", { name: "contextMenu.shareWithSomeone" })).toBeTruthy()
    fireEvent.click(sheet.getByRole("button", { name: "contextMenu.transferToInstance" }))

    await waitFor(() => expect(picks.map(({ pick }) => pick)).toEqual(["torrent.transfer"]))
    const target = picks[0].target
    expect(target?.kind === "ticks" ? target.hashes : undefined).toEqual(["hash-1"])
  })

  it("offers Transfer and Share for two selected torrents", () => {
    const view = renderCards(flatRows(3))
    longPress(cardOf(view.container, "Release 0"))
    fireEvent.click(cardOf(view.container, "Release 2"))

    const sheet = openTransferGroup(view)
    expect(sheet.getByRole("button", { name: "contextMenu.transferToInstance" })).toBeTruthy()
    expect(sheet.getByRole("button", { name: "contextMenu.shareWithSomeone" })).toBeTruthy()
  })

  it("offers neither in the demo", () => {
    scenario.isDemo = true
    const view = renderCards(flatRows(3))
    longPress(cardOf(view.container, "Release 1"))

    const sheet = openTransferGroup(view)
    expect(sheet.queryByRole("button", { name: "contextMenu.transferToInstance" })).toBeNull()
    expect(sheet.queryByRole("button", { name: "contextMenu.shareWithSomeone" })).toBeNull()
  })
})

describe("TorrentCardsMobile early mid-scroll page loading", () => {
  function scrollTo(endIndex: number, { isScrolling = true, scrollOffset = 100 } = {}) {
    const rowHeight = virtualizerHook.estimateSize?.() ?? 180
    const loaded = controller.current?.loadedRows ?? 0
    act(() => {
      virtualizerHook.onChange?.({
        isScrolling,
        scrollOffset,
        range: { startIndex: Math.max(0, endIndex - 10), endIndex },
        getVirtualItems: () => Array.from({ length: 11 }, (_, i) => {
          const index = Math.max(0, endIndex - 10) + i
          return { index, key: index, start: index * rowHeight, size: rowHeight }
        }),
        getTotalSize: () => loaded * rowHeight,
      }, isScrolling)
    })
  }

  it("loads the next rows while actively scrolling once within 100 rows of the end", () => {
    scenario.hasLoadedAll = false
    renderCards(flatRows(600))
    expect(controller.current?.loadedRows).toBe(100)

    scrollTo(10, { isScrolling: true })
    expect(controller.current?.loadedRows).toBe(200)

    scrollTo(99, { isScrolling: true })
    expect(controller.current?.loadedRows).toBe(200)

    scrollTo(100, { isScrolling: true })
    expect(controller.current?.loadedRows).toBe(300)
  })

  it("scales lookahead to 6000 px on ultra-compact 32 px cards", () => {
    localStorage.setItem(VIEW_MODE_KEY, "ultra-compact")
    scenario.hasLoadedAll = false
    renderCards(flatRows(600))
    act(() => controller.current?.reportNearEnd())
    expect(controller.current?.loadedRows).toBe(200)

    scrollTo(11, { isScrolling: true })
    expect(controller.current?.loadedRows).toBe(200)

    scrollTo(12, { isScrolling: true })
    expect(controller.current?.loadedRows).toBe(300)
  })

  it("does not load more when scrolled past the total list height", () => {
    scenario.hasLoadedAll = false
    renderCards(flatRows(600))

    scrollTo(50, { isScrolling: true, scrollOffset: 100 * 180 + 1 })
    expect(controller.current?.loadedRows).toBe(100)
  })
})
