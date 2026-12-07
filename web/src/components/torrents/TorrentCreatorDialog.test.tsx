/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { stubPhone } from "@/test/stubPhone"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TorrentCreatorDialog } from "./TorrentCreatorDialog"

const createTorrent = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api", () => ({ api: { createTorrent } }))
vi.mock("@/hooks/useInstanceCapabilities", () => ({
  useInstanceCapabilities: () => ({ data: { supportsPathAutocomplete: false } }),
}))
vi.mock("@/hooks/useInstanceTrackers", () => ({ useInstanceTrackers: () => ({ data: {}, isPending: false }) }))
vi.mock("@/hooks/useQBittorrentAppInfo", () => ({
  useQBittorrentAppInfo: () => ({ versionInfo: { isLibtorrent2: true, libtorrentMajorVersion: 2 } }),
}))
vi.mock("@/hooks/usePathAutocomplete", () => ({
  usePathAutocomplete: (onSelect: (path: string) => void) => ({
    suggestions: [],
    showSuggestions: false,
    highlightedIndex: -1,
    handleSelect: onSelect,
    handleInputChange: () => {},
    handleKeyDown: () => {},
    inputRef: { current: null },
    listRef: { current: null },
  }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

function createWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <TooltipProvider>{children}</TooltipProvider>
      </QueryClientProvider>
    )
  }
}

afterEach(() => {
  vi.clearAllMocks()
})

describe("TorrentCreatorDialog", () => {
  it("focuses sourcePath on desktop open", async () => {
    stubPhone("desktop")
    render(<TorrentCreatorDialog instanceId={1} open onOpenChange={vi.fn()} />, { wrapper: createWrapper() })

    await waitFor(() => expect(document.activeElement?.id).toBe("sourcePath"))
  })

  it("stays open on Cancel and Escape while creating", async () => {
    stubPhone("desktop")
    createTorrent.mockReturnValue(new Promise(() => {}))
    const onOpenChange = vi.fn()
    render(<TorrentCreatorDialog instanceId={1} open onOpenChange={onOpenChange} />, { wrapper: createWrapper() })

    fireEvent.change(screen.getByLabelText(/Source Path/i), { target: { value: "/data/show" } })
    fireEvent.click(screen.getByRole("button", { name: "Create Torrent" }))
    await waitFor(() => expect(createTorrent).toHaveBeenCalled())

    const dialog = screen.getByRole("dialog")
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    fireEvent.keyDown(dialog, { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
