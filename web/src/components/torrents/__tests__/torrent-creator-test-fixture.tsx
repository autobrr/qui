/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { afterEach, beforeEach, vi } from "vitest"
import { CREATOR_PRESETS_KEY } from "../torrent-creator-fields"

const { createTorrent, activeTrackers, activeTrackerURLs, getInstances, capabilities } = vi.hoisted(() => ({
  createTorrent: vi.fn(),
  activeTrackers: vi.fn(),
  activeTrackerURLs: vi.fn(),
  getInstances: vi.fn(),
  capabilities: { supportsPathAutocomplete: false, supportsTorrentCreation: false, webAPIVersion: "2.10.4" },
}))
export { createTorrent, activeTrackers, activeTrackerURLs, getInstances, capabilities }
vi.mock("@/lib/api", () => ({
  api: { createTorrent, getActiveTrackers: activeTrackers, getActiveTrackerURLs: activeTrackerURLs, getInstances },
}))
vi.mock("@/hooks/useInstanceCapabilities", () => ({ useInstanceCapabilities: () => ({ data: capabilities }) }))
vi.mock("@/hooks/useQBittorrentAppInfo", () => ({
  useQBittorrentAppInfo: () => ({ versionInfo: { isLibtorrent2: true, libtorrentMajorVersion: 2 } }),
}))
vi.mock("@/hooks/usePathAutocomplete", () => ({
  usePathAutocomplete: (onSelect: (path: string) => void) => ({
    suggestions: ["/remote/release"],
    showSuggestions: true,
    highlightedIndex: -1,
    handleSelect: onSelect,
    handleInputChange: () => {},
    handleKeyDown: () => {},
    inputRef: { current: null },
    listRef: { current: null },
  }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

HTMLElement.prototype.scrollIntoView ??= vi.fn()

export function createWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <TooltipProvider>{children}</TooltipProvider>
      </QueryClientProvider>
    )
  }
}

beforeEach(() => {
  _resetClientSettingsForTests()
  seedAndMarkReady({})
  createTorrent.mockResolvedValue({ taskID: "local-test" })
  activeTrackers.mockResolvedValue({})
  activeTrackerURLs.mockResolvedValue({})
  getInstances.mockResolvedValue([])
  Object.assign(capabilities, { supportsPathAutocomplete: false, supportsTorrentCreation: false, webAPIVersion: "2.10.4" })
})

afterEach(() => {
  vi.clearAllMocks()
  localStorage.removeItem("qui-incognito-mode")
  localStorage.removeItem(CREATOR_PRESETS_KEY)
  _resetClientSettingsForTests()
})
