/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { CommandPalette } from "@/components/command-palette/CommandPalette"
import { openCommandPalette } from "@/components/command-palette/open"
import { TorrentTableOptimized } from "@/components/torrents/TorrentTableOptimized"
import { TooltipProvider } from "@/components/ui/tooltip"
import { LayoutRouteProvider, useLayoutRoute } from "@/contexts/LayoutRouteContext"
import { MobileScrollProvider } from "@/contexts/MobileScrollContext"
import { TorrentSelectionProvider } from "@/contexts/TorrentSelectionContext"
import { BulkActionProvider } from "@/components/torrents/bulk-actions/BulkActionProvider"
import { api } from "@/lib/api"
import { _resetClientSettingsForTests, seedAndMarkReady, writeClientSetting } from "@/lib/client-settings"
import { TORRENT_ACTION_COMMANDS } from "@/lib/shortcuts/commands"
import { shortcutSettingKey } from "@/lib/shortcuts/effective-set"
import { attachShortcutListener, isCommandRegisteredForTests, resetShortcutListenerForTests } from "@/lib/shortcuts/listener"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react"
import { useLayoutEffect, type ComponentProps, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { makeTorrent } from "@/test/mockTorrent"
import { makeFilters } from "@/test/mockFilters"
import type { InstanceCapabilities } from "@/types"

const scenario = vi.hoisted(() => ({
  showsPreviousScope: false,
  totalCount: 3,
  capabilities: undefined as InstanceCapabilities | undefined,
}))

const HASH_A = "abcdef0123456789abcdef0123456789abcdef01"
const HASH_B = "1234567890abcdef1234567890abcdef12345678"
const HASH_C = "fedcba9876543210fedcba9876543210fedcba98"

const torrents = [
  makeTorrent({ hash: HASH_A, name: "Alpha", content_path: "/downloads/Alpha", state: "downloading", progress: 0.5 }),
  makeTorrent({
    hash: HASH_B, name: "Bravo", content_path: "/downloads/Bravo", state: "uploading", progress: 1,
    scheduled_delete: { seeding_time_seconds: 3 * 86400, ratio: 2, delete_files: false },
  }),
  makeTorrent({ hash: HASH_C, name: "Charlie", state: "stalledUP", progress: 1, seq_dl: true }),
]

vi.mock("react-i18next", async (importOriginal) => {
  const translation = {
    t: (key: string | string[]) => key,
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
    getTotalSize: () => count * 40,
    measure: vi.fn(),
    scrollToOffset: vi.fn(),
    scrollToIndex: vi.fn(),
  }
  return {
    useVirtualizer: (options: { count: number }) => {
      if (options.count !== count) {
        count = options.count
        items = Array.from({ length: count }, (_, index) => ({ index, key: index, start: index * 40, size: 40 }))
      }
      return virtualizer
    },
  }
})

vi.mock("@/lib/api", () => ({
  api: new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, {
    get: (target, prop: string) => (target[prop] ??= vi.fn(() => Promise.resolve(undefined))),
  }),
}))

vi.mock("@/components/command-palette/useDestinations", () => ({ useDestinations: () => [] }))
vi.mock("@/components/command-palette/useTorrentResults", () => {
  const results = { entries: [], noMatch: false }
  return { useTorrentResults: () => results }
})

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
    useTorrentsList: () => {
      result ??= {
        torrents,
        get totalCount() { return scenario.totalCount },
        stats: { total: torrents.length, downloading: 1, seeding: 2, paused: 0, error: 0, totalDownloadSpeed: 0, totalUploadSpeed: 0, totalDownloadData: 0, totalUploadData: 0, totalSize: 0 },
        counts: { status: {}, categories: {}, tags: {}, trackers: {} },
        categories: {},
        tags: [] as string[],
        trackerHealthSupported: false,
        serverState: null,
        get capabilities() { return scenario.capabilities },
        useSubcategories: false,
        isLoading: false,
        get showsPreviousScope() { return scenario.showsPreviousScope },
        isCachedData: false,
        isStaleData: false,
        isLoadingMore: false,
        hasLoadedAll: true,
        loadMore: vi.fn(),
        streamConnected: false,
        streamMeta: undefined,
        isStreaming: false,
        streamError: null,
        streamRetrying: false,
        streamNextRetryAt: undefined,
        streamRetryAttempt: 0,
        isCrossSeedFiltering: false,
        copyGroupsReady: undefined,
        isCrossInstanceEndpoint: false,
      }
      return result
    },
  }
})

function renderTable(props: Partial<ComponentProps<typeof TorrentTableOptimized>> = {}, palette = false) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <LayoutRouteProvider>
          <MobileScrollProvider>
            <TorrentSelectionProvider>
              <BulkActionProvider>
                {children}
                {palette && <OnTorrentList />}
                {palette && <CommandPalette />}
              </BulkActionProvider>
            </TorrentSelectionProvider>
          </MobileScrollProvider>
        </LayoutRouteProvider>
      </TooltipProvider>
    </QueryClientProvider>
  )
  return render(<TorrentTableOptimized instanceId={1} filters={makeFilters()} {...props} />, { wrapper })
}

function OnTorrentList() {
  const { setLayoutRouteState } = useLayoutRoute()
  useLayoutEffect(() => {
    setLayoutRouteState({ showInstanceControls: true, instanceId: 1 })
  }, [setLayoutRouteState])
  return null
}

function runFromPalette(text: string) {
  act(() => openCommandPalette())
  const field = document.querySelector<HTMLInputElement>("[data-command-palette] input")!
  fireEvent.change(field, { target: { value: text } })
  fireEvent.keyDown(field, { key: "Enter" })
}

function bind(command: string, key: string) {
  writeClientSetting(shortcutSettingKey(command), { added: [key], removed: [] })
}

function press(key: string, target: EventTarget = document.body): KeyboardEvent {
  const code = key.length === 1 ? `Key${key.toUpperCase()}` : key
  const shiftKey = /^[A-Z]$/.test(key)
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key, code, shiftKey })
  act(() => { target.dispatchEvent(event) })
  return event
}

function tick(container: HTMLElement, ...names: string[]) {
  for (const name of names) {
    fireEvent.click(within(container).getByText(name), { ctrlKey: true })
  }
}

function stubClipboard() {
  const writeText = vi.fn(async () => {})
  vi.stubGlobal("isSecureContext", true)
  vi.stubGlobal("navigator", { userAgent: navigator.userAgent, platform: navigator.platform, clipboard: { writeText } })
  return writeText
}

function dialogTitle() {
  return document.body.querySelector("[role=\"dialog\"] h2, [role=\"alertdialog\"] h2")?.textContent ?? null
}

function bulkActionBodies() {
  return vi.mocked(api.bulkAction).mock.calls.map(([, body]) => body)
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

let detachListener: () => void = () => {}

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
  scenario.totalCount = torrents.length
  scenario.showsPreviousScope = false
  scenario.capabilities = undefined
  detachListener = attachShortcutListener({ getPlatform: () => "other", getOnTorrentList: () => true })
})

afterEach(() => {
  detachListener()
  cleanup()
  resetShortcutListenerForTests()
  vi.clearAllMocks()
})

describe("torrent action Shortcuts on the torrent list", () => {
  it("owns every torrent action only while the list is mounted", () => {
    const view = renderTable()
    for (const command of TORRENT_ACTION_COMMANDS) {
      expect(isCommandRegisteredForTests(command.id), command.id).toBe(true)
    }
    view.unmount()
    for (const command of TORRENT_ACTION_COMMANDS) {
      expect(isCommandRegisteredForTests(command.id), command.id).toBe(false)
    }
  })

  it.each([
    ["torrent.copy-name", "Alpha\nBravo"],
    ["torrent.copy-hash", `${HASH_A}\n${HASH_B}`],
    ["torrent.copy-full-path", "/downloads/Alpha\n/downloads/Bravo"],
  ] as const)("copies the ticked rows immediately on %s without fetching", (id, expected) => {
    const clipboard = stubClipboard()
    bind(id, "c")
    const { container } = renderTable()
    expect(press("c").defaultPrevented).toBe(true)
    expect(clipboard).not.toHaveBeenCalled()
    tick(container, "Alpha", "Bravo")
    press("c")
    expect(clipboard).toHaveBeenCalledWith(expected)
    expect(api.getTorrentField).not.toHaveBeenCalled()
  })

  it("copies hashes past the loaded rows with the same Exclusions as the menu", async () => {
    const clipboard = stubClipboard()
    bind("torrent.copy-hash", "h")
    scenario.totalCount = 4
    const values = [HASH_A, HASH_C, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]
    vi.mocked(api.getTorrentField).mockResolvedValueOnce({ values, total: values.length })
    const { container } = renderTable()
    fireEvent.click(container.querySelectorAll("[role=checkbox]")[0])
    tick(container, "Bravo")
    press("h")
    await waitFor(() => expect(clipboard).toHaveBeenCalledWith(values.join("\n")))
    expect(api.getTorrentField).toHaveBeenCalledExactlyOnceWith(1, "hash", expect.objectContaining({ excludeHashes: [HASH_B] }))
  })

  it("copies the magnet link for the ticked torrent with one field request", async () => {
    const clipboard = stubClipboard()
    bind("torrent.copy-magnet-link", "m")
    const link = `magnet:?xt=urn:btih:${HASH_B}`
    vi.mocked(api.getTorrentField).mockResolvedValueOnce({ values: [link], total: 1 })
    const { container } = renderTable()
    tick(container, "Bravo")
    press("m")
    await waitFor(() => expect(clipboard).toHaveBeenCalledWith(link))
    expect(api.getTorrentField).toHaveBeenCalledExactlyOnceWith(1, "magnet_uri", { hashes: [HASH_B] })
  })

  describe.each([
    ["torrent.view-details", "contextMenu.viewDetails", "onTorrentSelect"],
    ["torrent.search-cross-seeds", "contextMenu.searchCrossSeeds", "onCrossSeedSearch"],
    ["torrent.manual-cross-seed", "contextMenu.manualCrossSeed", "onManualCrossSeed"],
  ] as const)("%s", (id, label, handler) => {
    it("needs one tick by key", () => {
      bind(id, "v")
      const open = vi.fn()
      const { container } = renderTable({ canCrossSeedSearch: true, [handler]: open })
      tick(container, "Bravo", "Charlie")
      expect(press("v").defaultPrevented).toBe(true)
      expect(open).not.toHaveBeenCalled()
      tick(container, "Charlie")
      press("v")
      expect(open).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ hash: HASH_B }))
    })

    it("uses the right-clicked row with three ticks", async () => {
      const open = vi.fn()
      const { container, findByText } = renderTable({ canCrossSeedSearch: true, [handler]: open })
      tick(container, "Alpha", "Bravo", "Charlie")
      fireEvent.contextMenu(within(container).getByText("Charlie"))
      const item = { selector: "[role=menuitem]" }
      if (id !== "torrent.view-details") {
        fireEvent.keyDown(await findByText("contextMenu.crossSeed", item), { key: "ArrowRight" })
      }
      fireEvent.click(await findByText(label, item))
      expect(open).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ hash: HASH_C }))
    })
  })

  it("filters by local matches only with one tick", async () => {
    bind("torrent.filter-cross-seeds", "f")
    const onFilterChange = vi.fn()
    vi.mocked(api.getLocalCrossSeedMatches).mockResolvedValueOnce([{
      ...torrents[2], instanceId: 1, instanceName: "Local", savePath: "", contentPath: "", matchType: "name",
    }])
    const { container } = renderTable({ onFilterChange })
    tick(container, "Alpha", "Bravo")
    press("f")
    expect(api.getLocalCrossSeedMatches).not.toHaveBeenCalled()
    tick(container, "Alpha")
    press("f")
    await waitFor(() => expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({ expr: `Hash == "${HASH_C}" || Hash == "${HASH_B}"` })))
    expect(api.getLocalCrossSeedMatches).toHaveBeenCalledExactlyOnceWith(1, HASH_B)
  })

  it("opens the delete dialog on Delete and on Backspace with one torrent ticked", async () => {
    const { container } = renderTable()
    tick(container, "Alpha")

    expect(press("Delete").defaultPrevented).toBe(true)
    await waitFor(() => expect(dialogTitle()).not.toBeNull())
    const deleteTitle = dialogTitle()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
    await waitFor(() => expect(dialogTitle()).toBeNull())

    expect(press("Backspace").defaultPrevented).toBe(true)
    await waitFor(() => expect(dialogTitle()).toBe(deleteTitle))
    expect(api.bulkAction).not.toHaveBeenCalled()
  })

  it("pauses the ticked torrents on a stored key, and the key types in a text field", async () => {
    bind("torrent.pause", "p")
    const { container } = renderTable()
    tick(container, "Alpha", "Bravo", "Charlie")

    const field = document.createElement("input")
    document.body.appendChild(field)
    field.focus()
    expect(press("p", field).defaultPrevented).toBe(false)
    expect(press("Backspace", field).defaultPrevented).toBe(false)
    expect(api.bulkAction).not.toHaveBeenCalled()
    field.remove()

    expect(press("p").defaultPrevented).toBe(true)
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledTimes(1))
    expect(bulkActionBodies()[0]).toMatchObject({ action: "pause", hashes: [HASH_A, HASH_B, HASH_C] })
    expect(dialogTitle()).toBeNull()
  })

  it("opens Rename on F2 with one torrent ticked and does nothing with three", async () => {
    const view = renderTable()
    tick(view.container, "Alpha", "Bravo", "Charlie")
    expect(press("F2").defaultPrevented).toBe(true)
    expect(dialogTitle()).toBeNull()

    tick(view.container, "Bravo", "Charlie")
    expect(press("F2").defaultPrevented).toBe(true)
    await waitFor(() => expect(dialogTitle()).not.toBeNull())
    expect(api.renameTorrent).not.toHaveBeenCalled()
  })

  it("asks before Recheck by key when more than one torrent is ticked, as the menu does", async () => {
    bind("torrent.recheck", "r")
    const { container } = renderTable()
    tick(container, "Alpha")
    press("r")
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledTimes(1))
    expect(bulkActionBodies()[0]).toMatchObject({ action: "recheck", hashes: [HASH_A] })
    expect(dialogTitle()).toBeNull()

    tick(container, "Bravo")
    press("r")
    await waitFor(() => expect(dialogTitle()).not.toBeNull())
    expect(api.bulkAction).toHaveBeenCalledTimes(1)
  })

  it("leaves the Exclusions out in Select all mode", async () => {
    bind("torrent.pause", "p")
    const { container } = renderTable()
    fireEvent.click(container.querySelectorAll("[role=\"checkbox\"]")[0])
    tick(container, "Bravo")

    press("p")
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledTimes(1))
    expect(bulkActionBodies()[0]).toMatchObject({ action: "pause", selectAll: true, excludeHashes: [HASH_B] })
  })

  it("swallows keys with no ticks and during a switch", async () => {
    bind("torrent.pause", "p")
    const view = renderTable()
    expect(press("p").defaultPrevented).toBe(true)
    expect(press("Delete").defaultPrevented).toBe(true)

    tick(view.container, "Alpha")
    scenario.showsPreviousScope = true
    view.rerender(<TorrentTableOptimized instanceId={1} filters={makeFilters({ status: ["completed"] })} />)
    expect(press("p").defaultPrevented).toBe(true)
    expect(press("Delete").defaultPrevented).toBe(true)

    await settle()
    expect(api.bulkAction).not.toHaveBeenCalled()
    expect(dialogTitle()).toBeNull()
  })

  it("toggles Sequential download only when it would change", async () => {
    bind("torrent.sequential-download-on", "s")
    bind("torrent.sequential-download-off", "shift+s")
    const { container } = renderTable()
    tick(container, "Charlie")

    expect(press("s").defaultPrevented).toBe(true)
    await settle()
    expect(api.bulkAction).not.toHaveBeenCalled()

    press("S")
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledTimes(1))
    expect(bulkActionBodies()[0]).toMatchObject({ action: "toggleSequentialDownload", enable: false, hashes: [HASH_C] })

    tick(container, "Alpha")
    press("s")
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledTimes(2))
    expect(bulkActionBodies()[1]).toMatchObject({ action: "toggleSequentialDownload", enable: true })
  })

  it("cancels only scheduled deletes on ticked torrents", async () => {
    bind("torrent.cancel-scheduled-delete", "x")
    const { container } = renderTable()
    tick(container, "Alpha")

    expect(press("x").defaultPrevented).toBe(true)
    await settle()
    expect(api.bulkAction).not.toHaveBeenCalled()

    tick(container, "Bravo")
    press("x")
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledTimes(1))
    expect(bulkActionBodies()[0]).toMatchObject({ action: "cancelScheduledDelete", hashes: [HASH_B], selectAll: false })
  })

  it("swallows Export by key while an export runs", async () => {
    bind("torrent.export", "e")
    scenario.capabilities = { supportsTorrentExport: true } as InstanceCapabilities
    let finishExport = () => {}
    vi.mocked(api.exportTorrent).mockReturnValueOnce(new Promise((resolve) => {
      finishExport = () => resolve({ blob: new Blob(), filename: "built.torrent" })
    }))
    const { container } = renderTable()
    tick(container, "Alpha")

    press("e")
    await waitFor(() => expect(api.exportTorrent).toHaveBeenCalledTimes(1))
    expect(press("e").defaultPrevented).toBe(true)
    await settle()
    expect(api.exportTorrent).toHaveBeenCalledTimes(1)
    await act(async () => finishExport())
  })

  it("swallows Set comment by key on an instance that does not offer it", async () => {
    bind("torrent.set-comment", "c")
    scenario.capabilities = { supportsSetComment: false } as InstanceCapabilities
    const { container } = renderTable()
    tick(container, "Alpha")

    expect(press("c").defaultPrevented).toBe(true)
    await settle()
    expect(dialogTitle()).toBeNull()
  })

  it("runs no torrent action while focus is inside the details panel or a dialog is open", async () => {
    bind("torrent.pause", "p")
    const { container } = renderTable()
    tick(container, "Alpha")

    const panel = document.createElement("div")
    panel.setAttribute("data-torrent-details-panel", "")
    const tabButton = document.createElement("button")
    panel.appendChild(tabButton)
    document.body.appendChild(panel)
    tabButton.focus()
    expect(press("p", tabButton).defaultPrevented).toBe(false)
    expect(press("Delete", tabButton).defaultPrevented).toBe(false)
    panel.remove()

    press("Delete")
    await waitFor(() => expect(dialogTitle()).not.toBeNull())
    expect(press("p").defaultPrevented).toBe(false)
    expect(api.bulkAction).not.toHaveBeenCalled()
  })

  it("leaves Backspace alone after the user removes it from Delete, and keeps Delete", async () => {
    writeClientSetting(shortcutSettingKey("torrent.delete"), { added: [], removed: ["backspace"] })
    const { container } = renderTable()
    tick(container, "Alpha")

    expect(press("Backspace").defaultPrevented).toBe(false)
    expect(dialogTitle()).toBeNull()
    expect(press("Delete").defaultPrevented).toBe(true)
    await waitFor(() => expect(dialogTitle()).not.toBeNull())
  })
})

describe("torrent actions in the command palette", () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = () => {}
    Element.prototype.scrollTo = () => {}
  })

  it("pauses the ticked torrents with the same request as the key", async () => {
    const { container } = renderTable({}, true)
    tick(container, "Alpha", "Bravo", "Charlie")
    runFromPalette("pau")

    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledTimes(1))
    expect(bulkActionBodies()[0]).toMatchObject({ action: "pause", hashes: [HASH_A, HASH_B, HASH_C] })
  })

  it("opens the delete dialog after the palette has left, and focus goes back to where it was", async () => {
    const { container } = renderTable({}, true)
    tick(container, "Alpha")
    const opener = document.body.appendChild(document.createElement("button"))
    opener.focus()
    runFromPalette("delete")

    await waitFor(() => expect(dialogTitle()).not.toBeNull())
    expect(document.querySelector("[data-command-palette]")).toBeNull()
    expect(api.bulkAction).not.toHaveBeenCalled()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
    await waitFor(() => expect(dialogTitle()).toBeNull())
    await settle()
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it("copies the ticked hash on a click on its row, before the palette closes", () => {
    const clipboard = stubClipboard()
    const { container } = renderTable({}, true)
    tick(container, "Bravo")
    act(() => openCommandPalette())
    fireEvent.click(within(document.querySelector<HTMLElement>("[data-command-palette]")!).getByText("torrents:contextMenu.copyHash"))

    expect(clipboard).toHaveBeenCalledWith(HASH_B)
  })

  it("lists no Rename row with three torrents ticked", () => {
    const { container } = renderTable({}, true)
    tick(container, "Alpha", "Bravo", "Charlie")
    act(() => openCommandPalette())
    fireEvent.change(document.querySelector("[data-command-palette] input")!, { target: { value: "rename" } })

    expect(document.querySelectorAll("[data-command-palette] [role=option]")).toHaveLength(0)
  })
})
