/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TorrentTableOptimized } from "@/components/torrents/TorrentTableOptimized"
import { TooltipProvider } from "@/components/ui/tooltip"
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
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { makeTorrent } from "@/test/mockTorrent"
import { makeFilters } from "@/test/mockFilters"
import type { InstanceCapabilities } from "@/types"

const scenario = vi.hoisted(() => ({
  showsPreviousScope: false,
  capabilities: undefined as InstanceCapabilities | undefined,
}))

const HASH_A = "abcdef0123456789abcdef0123456789abcdef01"
const HASH_B = "1234567890abcdef1234567890abcdef12345678"
const HASH_C = "fedcba9876543210fedcba9876543210fedcba98"

const torrents = [
  makeTorrent({ hash: HASH_A, name: "Alpha Release", state: "downloading", progress: 0.5 }),
  makeTorrent({
    hash: HASH_B, name: "Bravo Release", state: "uploading", progress: 1,
    scheduled_delete: { seeding_time_seconds: 3 * 86400, ratio: 2, delete_files: false },
  }),
  makeTorrent({ hash: HASH_C, name: "Charlie Release", state: "stalledUP", progress: 1, seq_dl: true }),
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
        totalCount: torrents.length,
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

function renderTable() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <MobileScrollProvider>
          <TorrentSelectionProvider>
            <BulkActionProvider>{children}</BulkActionProvider>
          </TorrentSelectionProvider>
        </MobileScrollProvider>
      </TooltipProvider>
    </QueryClientProvider>
  )
  return render(<TorrentTableOptimized instanceId={1} filters={makeFilters()} />, { wrapper })
}

function press(init: KeyboardEventInit, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

function tick(container: HTMLElement, ...names: string[]) {
  for (const name of names) {
    fireEvent.click(within(container).getByText(name), { ctrlKey: true })
  }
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
  it("registers an owner for every torrent action Command while the list shows, and drops it after", () => {
    const view = renderTable()
    for (const command of TORRENT_ACTION_COMMANDS) {
      expect(isCommandRegisteredForTests(command.id), command.id).toBe(true)
    }
    view.unmount()
    for (const command of TORRENT_ACTION_COMMANDS) {
      expect(isCommandRegisteredForTests(command.id), command.id).toBe(false)
    }
  })

  it("opens the delete dialog on Delete and on Backspace with one torrent ticked", async () => {
    const { container } = renderTable()
    tick(container, "Alpha Release")

    expect(press({ key: "Delete", code: "Delete" }).defaultPrevented).toBe(true)
    await waitFor(() => expect(dialogTitle()).not.toBeNull())
    const deleteTitle = dialogTitle()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
    await waitFor(() => expect(dialogTitle()).toBeNull())

    expect(press({ key: "Backspace", code: "Backspace" }).defaultPrevented).toBe(true)
    await waitFor(() => expect(dialogTitle()).toBe(deleteTitle))
    expect(api.bulkAction).not.toHaveBeenCalled()
  })

  it("pauses the ticked torrents on a stored key, and the key types in a text field", async () => {
    writeClientSetting(shortcutSettingKey("torrent.pause"), { added: ["p"], removed: [] })
    const { container } = renderTable()
    tick(container, "Alpha Release", "Bravo Release", "Charlie Release")

    const field = document.createElement("input")
    document.body.appendChild(field)
    field.focus()
    expect(press({ key: "p", code: "KeyP" }, field).defaultPrevented).toBe(false)
    expect(press({ key: "Backspace", code: "Backspace" }, field).defaultPrevented).toBe(false)
    expect(api.bulkAction).not.toHaveBeenCalled()
    field.remove()

    expect(press({ key: "p", code: "KeyP" }).defaultPrevented).toBe(true)
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledTimes(1))
    expect(bulkActionBodies()[0]).toMatchObject({ action: "pause", hashes: [HASH_A, HASH_B, HASH_C] })
    expect(dialogTitle()).toBeNull()
  })

  it("opens Rename on F2 with one torrent ticked and does nothing with three", async () => {
    const view = renderTable()
    tick(view.container, "Alpha Release", "Bravo Release", "Charlie Release")
    expect(press({ key: "F2", code: "F2" }).defaultPrevented).toBe(true)
    expect(dialogTitle()).toBeNull()

    tick(view.container, "Bravo Release", "Charlie Release")
    expect(press({ key: "F2", code: "F2" }).defaultPrevented).toBe(true)
    await waitFor(() => expect(dialogTitle()).not.toBeNull())
    expect(api.renameTorrent).not.toHaveBeenCalled()
  })

  it("asks before Recheck by key when more than one torrent is ticked, as the menu does", async () => {
    writeClientSetting(shortcutSettingKey("torrent.recheck"), { added: ["r"], removed: [] })
    const { container } = renderTable()
    tick(container, "Alpha Release")
    press({ key: "r", code: "KeyR" })
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledTimes(1))
    expect(bulkActionBodies()[0]).toMatchObject({ action: "recheck", hashes: [HASH_A] })
    expect(dialogTitle()).toBeNull()

    tick(container, "Bravo Release")
    press({ key: "r", code: "KeyR" })
    await waitFor(() => expect(dialogTitle()).not.toBeNull())
    expect(api.bulkAction).toHaveBeenCalledTimes(1)
  })

  it("leaves the Exclusions out in Select all mode", async () => {
    writeClientSetting(shortcutSettingKey("torrent.pause"), { added: ["p"], removed: [] })
    const { container } = renderTable()
    fireEvent.click(container.querySelectorAll("[role=\"checkbox\"]")[0])
    tick(container, "Bravo Release")

    press({ key: "p", code: "KeyP" })
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledTimes(1))
    expect(bulkActionBodies()[0]).toMatchObject({ action: "pause", selectAll: true, excludeHashes: [HASH_B] })
  })

  it("swallows a torrent action key with nothing ticked and during a switch, and runs nothing", async () => {
    writeClientSetting(shortcutSettingKey("torrent.pause"), { added: ["p"], removed: [] })
    const view = renderTable()
    expect(press({ key: "p", code: "KeyP" }).defaultPrevented).toBe(true)
    expect(press({ key: "Delete", code: "Delete" }).defaultPrevented).toBe(true)

    tick(view.container, "Alpha Release")
    scenario.showsPreviousScope = true
    view.rerender(<TorrentTableOptimized instanceId={1} filters={makeFilters({ status: ["completed"] })} />)
    expect(press({ key: "p", code: "KeyP" }).defaultPrevented).toBe(true)
    expect(press({ key: "Delete", code: "Delete" }).defaultPrevented).toBe(true)

    await settle()
    expect(api.bulkAction).not.toHaveBeenCalled()
    expect(dialogTitle()).toBeNull()
  })

  it("runs Sequential download on and off by key only on torrents that it changes", async () => {
    writeClientSetting(shortcutSettingKey("torrent.sequential-download-on"), { added: ["s"], removed: [] })
    writeClientSetting(shortcutSettingKey("torrent.sequential-download-off"), { added: ["shift+s"], removed: [] })
    const { container } = renderTable()
    tick(container, "Charlie Release")

    expect(press({ key: "s", code: "KeyS" }).defaultPrevented).toBe(true)
    await settle()
    expect(api.bulkAction).not.toHaveBeenCalled()

    press({ key: "S", code: "KeyS", shiftKey: true })
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledTimes(1))
    expect(bulkActionBodies()[0]).toMatchObject({ action: "toggleSequentialDownload", enable: false, hashes: [HASH_C] })

    tick(container, "Alpha Release")
    press({ key: "s", code: "KeyS" })
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledTimes(2))
    expect(bulkActionBodies()[1]).toMatchObject({ action: "toggleSequentialDownload", enable: true })
  })

  it("cancels the scheduled delete of the ticked torrents by key, and does nothing when none has one", async () => {
    writeClientSetting(shortcutSettingKey("torrent.cancel-scheduled-delete"), { added: ["x"], removed: [] })
    const { container } = renderTable()
    tick(container, "Alpha Release")

    expect(press({ key: "x", code: "KeyX" }).defaultPrevented).toBe(true)
    await settle()
    expect(api.bulkAction).not.toHaveBeenCalled()

    tick(container, "Bravo Release")
    press({ key: "x", code: "KeyX" })
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledTimes(1))
    expect(bulkActionBodies()[0]).toMatchObject({ action: "cancelScheduledDelete", hashes: [HASH_B], selectAll: false })
  })

  it("swallows Export by key while an export runs", async () => {
    writeClientSetting(shortcutSettingKey("torrent.export"), { added: ["e"], removed: [] })
    scenario.capabilities = { supportsTorrentExport: true } as InstanceCapabilities
    let finishExport = () => {}
    vi.mocked(api.exportTorrent).mockReturnValueOnce(new Promise((resolve) => {
      finishExport = () => resolve({ blob: new Blob(), filename: "built.torrent" })
    }))
    const { container } = renderTable()
    tick(container, "Alpha Release")

    press({ key: "e", code: "KeyE" })
    await waitFor(() => expect(api.exportTorrent).toHaveBeenCalledTimes(1))
    expect(press({ key: "e", code: "KeyE" }).defaultPrevented).toBe(true)
    await settle()
    expect(api.exportTorrent).toHaveBeenCalledTimes(1)
    await act(async () => finishExport())
  })

  it("swallows Set comment by key on an instance that does not offer it", async () => {
    writeClientSetting(shortcutSettingKey("torrent.set-comment"), { added: ["c"], removed: [] })
    scenario.capabilities = { supportsSetComment: false } as InstanceCapabilities
    const { container } = renderTable()
    tick(container, "Alpha Release")

    expect(press({ key: "c", code: "KeyC" }).defaultPrevented).toBe(true)
    await settle()
    expect(dialogTitle()).toBeNull()
  })

  it("runs no torrent action while focus is inside the details panel or a dialog is open", async () => {
    writeClientSetting(shortcutSettingKey("torrent.pause"), { added: ["p"], removed: [] })
    const { container } = renderTable()
    tick(container, "Alpha Release")

    const panel = document.createElement("div")
    panel.setAttribute("data-torrent-details-panel", "")
    const tabButton = document.createElement("button")
    panel.appendChild(tabButton)
    document.body.appendChild(panel)
    tabButton.focus()
    expect(press({ key: "p", code: "KeyP" }, tabButton).defaultPrevented).toBe(false)
    expect(press({ key: "Delete", code: "Delete" }, tabButton).defaultPrevented).toBe(false)
    panel.remove()

    press({ key: "Delete", code: "Delete" })
    await waitFor(() => expect(dialogTitle()).not.toBeNull())
    expect(press({ key: "p", code: "KeyP" }).defaultPrevented).toBe(false)
    expect(api.bulkAction).not.toHaveBeenCalled()
  })

  it("leaves Backspace alone after the user removes it from Delete, and keeps Delete", async () => {
    writeClientSetting(shortcutSettingKey("torrent.delete"), { added: [], removed: ["backspace"] })
    const { container } = renderTable()
    tick(container, "Alpha Release")

    expect(press({ key: "Backspace", code: "Backspace" }).defaultPrevented).toBe(false)
    expect(dialogTitle()).toBeNull()
    expect(press({ key: "Delete", code: "Delete" }).defaultPrevented).toBe(true)
    await waitFor(() => expect(dialogTitle()).not.toBeNull())
  })
})
