/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  listBlocklist: vi.fn(() => Promise.resolve([])),
  addBlocklist: vi.fn(() => Promise.resolve({})),
  emptyQuery: { data: undefined },
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({
    t: (key: string, opts?: { name?: string }) => opts?.name === undefined ? key : `${key}:${opts.name}`,
  }),
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/hooks/useDateTimeFormatters", () => ({
  useDateTimeFormatters: () => ({ formatDate: (date: Date) => date.toISOString() }),
}))
vi.mock("@/hooks/useTrackerCustomizations", () => ({ useTrackerCustomizations: () => mocks.emptyQuery }))
vi.mock("@/hooks/useTrackerIcons", () => ({ useTrackerIcons: () => mocks.emptyQuery }))
const incognitoState = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => {
  const off: [boolean, (value: boolean) => void] = [false, () => {}]
  const on: [boolean, (value: boolean) => void] = [true, () => {}]
  return { useIncognitoMode: () => incognitoState.on ? on : off }
})
vi.mock("@/lib/api", () => ({
  api: {
    listCrossSeedBlocklist: mocks.listBlocklist,
    addCrossSeedBlocklist: mocks.addBlocklist,
    deleteCrossSeedBlocklist: vi.fn(),
  },
}))

import { TooltipProvider } from "@/components/ui/tooltip"
import { api } from "@/lib/api"
import { useIncognito } from "@/lib/incognito"
import { planted, plantedValuesIn } from "@/test/planted"
import type { Instance } from "@/types"
import { toast } from "sonner"
import { BlocklistTab } from "../BlocklistTab"

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  incognitoState.on = false
})

function blockHash(hash: string) {
  fireEvent.click(screen.getByText("blocklist.blockHash"))
  fireEvent.change(screen.getByPlaceholderText("blocklist.infohashPlaceholder"), { target: { value: hash } })
  fireEvent.click(screen.getByText("blocklist.addDialog.submit"))
}

const alpha = { id: 1, name: "alpha" } as Instance
const beta = { id: 2, name: "beta" } as Instance

describe("BlocklistTab instance", () => {
  it("keeps the first instance it showed when the instances are reordered", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const view = render(
      <QueryClientProvider client={client}>
        <BlocklistTab instances={[alpha, beta]} />
      </QueryClientProvider>
    )
    view.rerender(
      <QueryClientProvider client={client}>
        <BlocklistTab instances={[beta, alpha]} />
      </QueryClientProvider>
    )

    blockHash("a".repeat(40))

    await waitFor(() => expect(mocks.addBlocklist).toHaveBeenCalledTimes(1))
    expect(mocks.addBlocklist.mock.calls[0]).toEqual([{ instanceId: 1, infoHash: "a".repeat(40), note: undefined }])
  })

  it("shows the blocked torrents of its own instance from one list of every instance", async () => {
    const mine = { instanceId: 1, infoHash: "e".repeat(40), torrentName: "Show.S01.1080p-GRP", createdAt: "2026-11-28T19:59:57Z" }
    const other = { instanceId: 2, infoHash: "f".repeat(40), torrentName: "Film.2019.2160p-ABC", createdAt: "2026-11-28T19:59:57Z" }
    mocks.listBlocklist.mockImplementationOnce(() => Promise.resolve([mine, other] as never[]))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <BlocklistTab instances={[alpha, beta]} />
        </TooltipProvider>
      </QueryClientProvider>
    )

    await screen.findByText(mine.torrentName)
    expect(screen.queryByText(other.torrentName)).toBeNull()
    expect(mocks.listBlocklist.mock.calls).toEqual([[]])
  })

  it("moves to the first instance when its instance is removed", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const view = render(
      <QueryClientProvider client={client}>
        <BlocklistTab instances={[alpha, beta]} />
      </QueryClientProvider>
    )
    view.rerender(
      <QueryClientProvider client={client}>
        <BlocklistTab instances={[beta]} />
      </QueryClientProvider>
    )

    blockHash("b".repeat(40))

    await waitFor(() => expect(mocks.addBlocklist).toHaveBeenCalledTimes(1))
    expect(mocks.addBlocklist.mock.calls[0]).toEqual([{ instanceId: 2, infoHash: "b".repeat(40), note: undefined }])
  })
})

describe("BlocklistTab note", () => {
  it("saves a new note for the hash of the row it opens", async () => {
    const entry = { instanceId: 1, infoHash: "c".repeat(40), torrentName: "Quiet.Harbor.S01.1080p.WEB-DL-NOGRP", note: "old", createdAt: "2026-11-28T19:59:57Z" }
    mocks.listBlocklist.mockImplementationOnce(() => Promise.resolve([entry] as never[]))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <BlocklistTab instances={[alpha]} />
        </TooltipProvider>
      </QueryClientProvider>
    )

    fireEvent.click(await screen.findByText(entry.torrentName))
    fireEvent.change(screen.getByDisplayValue("old"), { target: { value: "bad files" } })
    fireEvent.click(screen.getByText("blocklist.editDialog.save"))

    await waitFor(() => expect(mocks.addBlocklist).toHaveBeenCalledTimes(1))
    expect(mocks.addBlocklist.mock.calls[0]).toEqual([{ instanceId: 1, infoHash: entry.infoHash, note: "bad files" }])
  })
})

describe("BlocklistTab incognito", () => {
  it("shows the fake name and tracker of a blocked torrent", async () => {
    incognitoState.on = true
    const entry = { instanceId: 1, infoHash: "d".repeat(40), torrentName: "Amber.Coast.S03.2160p.WEB-DL-PLANTGRP", tracker: "tracker.planted.example", createdAt: "2026-11-28T19:59:57Z" }
    mocks.listBlocklist.mockImplementationOnce(() => Promise.resolve([entry] as never[]))
    const fake = renderHook(() => useIncognito()).result.current
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const view = render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <BlocklistTab instances={[alpha]} />
        </TooltipProvider>
      </QueryClientProvider>
    )

    await screen.findByText(fake.torrentName({ hash: entry.infoHash, name: entry.torrentName }))
    const shown = view.container.textContent ?? ""
    expect(shown).toContain(fake.tracker(entry.tracker))
    expect(shown).not.toContain("Amber.Coast")
    expect(shown).not.toContain("planted")
  })

  it("shows the fake name and hash of a blocked torrent in its editor", async () => {
    incognitoState.on = true
    const entry = { instanceId: 1, infoHash: planted.hash, torrentName: planted.name, tracker: planted.tracker, createdAt: "2026-11-28T19:59:57Z" }
    mocks.listBlocklist.mockImplementationOnce(() => Promise.resolve([entry] as never[]))
    const fake = renderHook(() => useIncognito()).result.current
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <BlocklistTab instances={[alpha]} />
        </TooltipProvider>
      </QueryClientProvider>
    )

    fireEvent.click(await screen.findByText(fake.torrentName({ hash: entry.infoHash, name: entry.torrentName })))
    const dialog = await screen.findByRole("dialog")

    expect(dialog.textContent).toContain(fake.hash(entry.infoHash))
    expect(plantedValuesIn(dialog.textContent)).toEqual([])
  })

  it("shows the fake hash of a blocked torrent without a name", async () => {
    incognitoState.on = true
    mocks.listBlocklist.mockImplementationOnce(() => Promise.resolve([{ instanceId: 1, infoHash: planted.hash, createdAt: "2026-11-28T19:59:57Z" }] as never[]))
    const fake = renderHook(() => useIncognito()).result.current
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const view = render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <BlocklistTab instances={[alpha]} />
        </TooltipProvider>
      </QueryClientProvider>
    )

    await screen.findByText(fake.hash(planted.hash))
    expect(plantedValuesIn(view.container.textContent)).toEqual([])

    fireEvent.click(screen.getByRole("button", { name: "blocklist.remove" }))
    const confirm = await screen.findByRole("alertdialog")

    expect(confirm.textContent).toContain(fake.hash(planted.hash))
    expect(plantedValuesIn(confirm.textContent)).toEqual([])
  })

  it("hides the backend error of a failed removal", async () => {
    incognitoState.on = true
    mocks.listBlocklist.mockImplementationOnce(() => Promise.resolve([{ instanceId: 1, infoHash: planted.hash, createdAt: "2026-11-28T19:59:57Z" }] as never[]))
    vi.mocked(api.deleteCrossSeedBlocklist).mockRejectedValueOnce(new Error(`torrent ${planted.hash} not found`))
    const fake = renderHook(() => useIncognito()).result.current
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <BlocklistTab instances={[alpha]} />
        </TooltipProvider>
      </QueryClientProvider>
    )

    await screen.findByText(fake.hash(planted.hash))
    fireEvent.click(screen.getByRole("button", { name: "blocklist.remove" }))
    const confirm = await screen.findByRole("alertdialog")
    fireEvent.click(within(confirm).getByRole("button", { name: "blocklist.remove" }))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(plantedValuesIn(JSON.stringify(vi.mocked(toast.error).mock.calls))).toEqual([])
  })
})
