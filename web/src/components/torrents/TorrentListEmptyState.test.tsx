/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TorrentListEmptyState } from "@/components/torrents/TorrentListEmptyState"
import type { Narrowing } from "@/hooks/useTorrentListNarrowing"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

describe("TorrentListEmptyState", () => {
  it.each<[string, Narrowing[], string, string]>([
    ["filters and a search", ["sidebar", "columns", "search"], "emptyState.noFilterMatches", "filterSidebar.clearFiltersAndSearch"],
    ["column filters", ["columns"], "emptyState.noFilterMatches", "columnFilter.clearFilters"],
    ["sidebar filters", ["sidebar"], "emptyState.noFilterMatches", "columnFilter.clearFilters"],
    ["a search", ["search"], "emptyState.noSearchMatches", "common:header.clearSearch"],
  ])("offers a clear button when %s hide every torrent", async (_, active, message, label) => {
    const clear = vi.fn()
    render(<TorrentListEmptyState narrowing={{ active, clear }} />)

    expect(screen.getByText(message)).not.toBeNull()
    await userEvent.click(screen.getByRole("button", { name: label }))
    expect(clear).toHaveBeenCalledExactlyOnceWith(active)
  })

  it("shows no button when nothing narrows the list", () => {
    render(<TorrentListEmptyState narrowing={{ active: [], clear: vi.fn() }} />)

    expect(screen.getByText("emptyState.noTorrents")).not.toBeNull()
    expect(screen.queryByRole("button")).toBeNull()
  })
})
