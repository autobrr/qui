/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { stubCloseWatcher } from "@/test/stubCloseWatcher"
import { stubPhone } from "@/test/stubPhone"
import type { ManualCrossSeedProposalsResponse } from "@/types"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AddTorrentDialog } from "./AddTorrentDialog"

const mocks = vi.hoisted(() => ({
  api: {
    addTorrent: vi.fn(),
    checkTorrentDuplicates: vi.fn(),
    getInstancePreferenceView: vi.fn(),
    getManualCrossSeedProposals: vi.fn(),
    checkManualAssemble: vi.fn(),
    applyManualAssemble: vi.fn(),
    applyManualCrossSeed: vi.fn(),
    listCrossSeedRoutes: vi.fn(),
    getInstances: vi.fn(),
  },
  metadata: {
    data: {
      categories: { tv: { name: "tv", savePath: "/data/tv" } },
      tags: ["cross-seed", "freeleech", "fresh-tag"],
    },
  },
}))

vi.mock("@/lib/api", () => ({ api: mocks.api }))
vi.mock("@/lib/manual-cross-seed", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/manual-cross-seed")>(),
  fileToBase64: async (file: File) => file.name,
}))
vi.mock("@/hooks/useInstanceMetadata", () => ({ useInstanceMetadata: () => mocks.metadata }))
vi.mock("@/hooks/useInstanceCapabilities", () => ({
  useInstanceCapabilities: () => ({ data: { supportsTorrentTmpPath: false, supportsPathAutocomplete: false, supportsTorrentCreation: true } }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))

function createWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <RouterContextProvider router={router}>
        <QueryClientProvider client={client}>
          <TooltipProvider>{children}</TooltipProvider>
        </QueryClientProvider>
      </RouterContextProvider>
    )
  }
}

function makeProposal(hash: string, name: string, defaultTags: string[]): ManualCrossSeedProposalsResponse {
  return {
    packMode: false,
    packEpisodeCount: 0,
    assemblyUnavailableReason: "",
    proposalLimit: 10,
    proposalsTruncated: false,
    sourceName: name,
    sourceSize: 1024,
    sourceFileCount: 1,
    defaultTags,
    pinnedCategory: "",
    proposals: [{ hash, name, size: 1024, category: "tv", effectiveSavePath: "/data/tv", overlapBytes: 1024, overlapFraction: 1 }],
  }
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  mocks.api.checkTorrentDuplicates.mockResolvedValue({ duplicates: [] })
  mocks.api.getInstancePreferenceView.mockReturnValue(new Promise(() => {}))
  mocks.api.listCrossSeedRoutes.mockResolvedValue([])
  mocks.api.getInstances.mockResolvedValue([])
})

afterEach(() => {
  vi.clearAllMocks()
})

describe("AddTorrentDialog manual cross-seed handoff guards", () => {
  it("never stacks two form dialogs on phone, returns to Add Torrent on cancel keeping the file, and closes both on apply", async () => {
    stubPhone("upright")
    const file = new File(["x"], "Cedar.Harbor.S01E01.torrent")
    mocks.api.getManualCrossSeedProposals.mockResolvedValue(
      makeProposal("1111111111111111111111111111111111111111", "Cedar.Harbor.S01E01", ["cross-seed"])
    )
    mocks.api.applyManualCrossSeed.mockResolvedValue({ success: true, results: [] })
    const onOpenChange = vi.fn()

    const { rerender } = render(
      <AddTorrentDialog instanceId={1} open onOpenChange={onOpenChange} dropPayload={{ type: "file", files: [file] }} />,
      { wrapper: createWrapper() }
    )
    rerender(<AddTorrentDialog instanceId={1} open onOpenChange={onOpenChange} dropPayload={null} />)

    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    fireEvent.click(await screen.findByRole("button", { name: "Match manually" }))

    await waitFor(() => expect(screen.getByRole("heading", { name: "Manual cross-seed match" })).toBeTruthy())
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    expect(screen.queryByRole("heading", { name: "Add New Torrent" })).toBeNull()
    expect(onOpenChange).not.toHaveBeenCalledWith(false)

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))

    await waitFor(() => expect(screen.getByRole("heading", { name: "Add New Torrent" })).toBeTruthy())
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    expect(screen.getByText("Cedar.Harbor.S01E01.torrent")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Match manually" }))
    await waitFor(() => expect(screen.getByRole("heading", { name: "Manual cross-seed match" })).toBeTruthy())
    await waitFor(() => expect(screen.getByRole("button", { name: "Add cross-seed" }).hasAttribute("disabled")).toBe(false))
    fireEvent.click(screen.getByRole("button", { name: "Add cross-seed" }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it("resets stale Manual tag edits when AddTorrentDialog closes externally", async () => {
    stubPhone("desktop")
    const fileA = new File(["a"], "First.Show.S01E01.torrent")
    const fileB = new File(["b"], "Second.Show.S01E02.torrent")
    mocks.api.getManualCrossSeedProposals.mockImplementation(async ({ torrentData }: { torrentData: string }) => {
      if (torrentData === fileA.name) {
        return makeProposal("1111111111111111111111111111111111111111", "First.Show.S01E01", ["cross-seed"])
      }
      return makeProposal("2222222222222222222222222222222222222222", "Second.Show.S01E02", ["fresh-tag"])
    })
    mocks.api.applyManualCrossSeed.mockResolvedValue({ success: true, results: [] })

    const onOpenChange = vi.fn()
    const { rerender } = render(
      <AddTorrentDialog instanceId={1} open onOpenChange={onOpenChange} dropPayload={{ type: "file", files: [fileA] }} />,
      { wrapper: createWrapper() }
    )
    rerender(<AddTorrentDialog instanceId={1} open onOpenChange={onOpenChange} dropPayload={null} />)

    fireEvent.click(await screen.findByRole("button", { name: "Match manually" }))
    await waitFor(() => expect(screen.getByRole("heading", { name: "Manual cross-seed match" })).toBeTruthy())
    await waitFor(() => expect(screen.getByText("cross-seed")).toBeTruthy())

    fireEvent.click(document.getElementById("manual-cross-seed-tags") as HTMLElement)
    fireEvent.click(await screen.findByRole("option", { name: "freeleech" }))

    rerender(<AddTorrentDialog instanceId={1} open={false} onOpenChange={onOpenChange} dropPayload={null} />)
    rerender(<AddTorrentDialog instanceId={1} open onOpenChange={onOpenChange} dropPayload={{ type: "file", files: [fileB] }} />)
    rerender(<AddTorrentDialog instanceId={1} open onOpenChange={onOpenChange} dropPayload={null} />)

    fireEvent.click(await screen.findByRole("button", { name: "Match manually" }))
    await waitFor(() => expect(screen.getByRole("heading", { name: "Manual cross-seed match" })).toBeTruthy())
    await waitFor(() => expect(screen.getByRole("button", { name: "Add cross-seed" }).hasAttribute("disabled")).toBe(false))
    fireEvent.click(screen.getByRole("button", { name: "Add cross-seed" }))

    await waitFor(() => expect(mocks.api.applyManualCrossSeed).toHaveBeenCalledWith(expect.objectContaining({
      targetHash: "2222222222222222222222222222222222222222",
      tags: ["fresh-tag"],
    })))
  })

  it("blocks opening Manual cross-seed while Add Torrent is submitting", async () => {
    stubPhone("desktop")
    const file = new File(["a"], "First.Show.S01E01.torrent")
    mocks.api.addTorrent.mockReturnValue(new Promise(() => {}))

    const onOpenChange = vi.fn()
    const { rerender } = render(
      <AddTorrentDialog instanceId={1} open onOpenChange={onOpenChange} dropPayload={{ type: "file", files: [file] }} />,
      { wrapper: createWrapper() }
    )
    rerender(<AddTorrentDialog instanceId={1} open onOpenChange={onOpenChange} dropPayload={null} />)

    const matchButton = await screen.findByRole("button", { name: "Match manually" })
    expect(matchButton.hasAttribute("disabled")).toBe(false)

    fireEvent.click(screen.getByRole("button", { name: "Add Torrent" }))
    await waitFor(() => expect(mocks.api.addTorrent).toHaveBeenCalledTimes(1))

    await waitFor(() => expect(matchButton.hasAttribute("disabled")).toBe(true))
    fireEvent.click(matchButton)
    expect(screen.queryByRole("heading", { name: "Manual cross-seed match" })).toBeNull()
  })
})

const magnet = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567"

function openAddTorrentWithMagnet() {
  render(<AddTorrentDialog instanceId={1} />, { wrapper: createWrapper() })
  fireEvent.click(screen.getByRole("button", { name: "Add Torrent" }))
  fireEvent.mouseDown(screen.getByRole("tab", { name: "URL" }))
  fireEvent.change(screen.getByLabelText("URLs / Magnet Links"), { target: { value: magnet } })
}

it("Back closes Tags and keeps the typed magnet until the next Back closes Add torrent", async () => {
  stubPhone("upright")
  const back = stubCloseWatcher()
  openAddTorrentWithMagnet()
  fireEvent.click(screen.getByRole("button", { name: "Add tags" }))
  await screen.findByRole("option", { name: "freeleech" })

  back()
  expect(screen.queryByRole("option", { name: "freeleech" })).toBeNull()
  expect(screen.getByDisplayValue(magnet)).toBeTruthy()

  back()
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(back()).toBe("navigate")
})

it.each(["Back after failure", "Escape", "Cancel"])("repeated Back leaves the upload open until %s", async action => {
  stubPhone("upright")
  const back = stubCloseWatcher()
  let fail: (error: Error) => void = () => {}
  mocks.api.addTorrent.mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
  openAddTorrentWithMagnet()
  fireEvent.click(screen.getByRole("button", { name: "Add Torrent" }))
  await waitFor(() => expect(mocks.api.addTorrent).toHaveBeenCalledOnce())
  await screen.findByRole("button", { name: "Adding..." })

  expect(back()).toBe("handled")
  expect(back()).toBe("handled")
  expect(screen.getByDisplayValue(magnet)).toBeTruthy()

  if (action === "Escape") {
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
  } else if (action === "Cancel") {
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  } else {
    fail(new Error("Upload failed"))
    await screen.findByRole("button", { name: "Add Torrent" })
    back()
  }
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(back()).toBe("navigate")
})
