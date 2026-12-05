/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { AutodiscoveryDialog } from "@/components/indexers/AutodiscoveryDialog"
import { TooltipProvider } from "@/components/ui/tooltip"
import { api } from "@/lib/api"
import type { JackettIndexer, TorznabIndexer } from "@/types"
import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"

vi.mock("@/lib/api")
vi.mock("@/components/ui/scroll-area", () => ({ ScrollArea: "div" }))
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

it("imports only the selected usable row into its matching connection", async () => {
  vi.mocked(api.discoverJackettIndexers).mockResolvedValue({
    indexers: [
      { id: "shared", name: "Target", backend: "prowlarr" },
      { id: "shared", name: "Other", backend: "prowlarr" },
      { id: " ", name: "Missing", backend: "prowlarr" },
    ] as JackettIndexer[],
  })
  const existing = [
    { id: 9, name: "Wrong", base_url: "http://localhost:9696/", backend: "prowlarr", indexer_id: "shared" },
    { id: 2, name: "Target", base_url: "http://localhost:9696/", backend: "prowlarr", indexer_id: "shared" },
    { id: 4, name: "Target", base_url: "http://other:9696", backend: "prowlarr", indexer_id: "shared" },
    { id: 3, name: "Target", base_url: "http://localhost:9696", backend: "jackett", indexer_id: "shared" },
    { id: 1, name: "Target", base_url: "http://localhost:9696", backend: "prowlarr", indexer_id: "other" },
  ] as TorznabIndexer[]
  vi.mocked(api.listTorznabIndexers).mockResolvedValue(existing)
  vi.mocked(api.updateTorznabIndexer).mockResolvedValue(existing[1])

  render(<AutodiscoveryDialog open onClose={vi.fn()} indexers={[existing[0]]} />)
  fireEvent.click(screen.getByText("http://localhost:9696/"))
  fireEvent.click(screen.getByText("indexers.autodiscovery.buttons.discover"))

  const checkboxes = await screen.findAllByRole("checkbox")
  expect(screen.queryByText("Missing")).toBeNull()
  expect(checkboxes).toHaveLength(2)
  fireEvent.click(checkboxes[0])
  fireEvent.click(screen.getByText("indexers.autodiscovery.buttons.import"))

  await screen.findByText("indexers.autodiscovery.buttons.discover")
  expect(api.updateTorznabIndexer).toHaveBeenCalledExactlyOnceWith(2, expect.objectContaining({
    backend: "prowlarr",
    base_url: "http://localhost:9696",
    indexer_id: "shared",
  }))
  expect(api.createTorznabIndexer).not.toHaveBeenCalled()
})

it("picks the configured new rows, keeps the dialog open on a failed import, and offers to retry only the failed rows", async () => {
  vi.mocked(api.discoverJackettIndexers).mockResolvedValue({
    indexers: [
      { id: "a", name: "Alder", backend: "prowlarr", configured: true },
      { id: "b", name: "Birch", backend: "prowlarr", configured: true },
      { id: "c", name: "Cedar", backend: "prowlarr", configured: false },
    ] as JackettIndexer[],
  })
  vi.mocked(api.listTorznabIndexers).mockResolvedValue([])
  vi.mocked(api.createTorznabIndexer).mockReset()
  vi.mocked(api.createTorznabIndexer)
    .mockResolvedValueOnce({ id: 10 } as TorznabIndexer)
    .mockRejectedValueOnce(new Error("bad api key"))
  const onClose = vi.fn()

  render(<TooltipProvider><AutodiscoveryDialog open onClose={onClose} indexers={[]} /></TooltipProvider>)
  fireEvent.change(screen.getByPlaceholderText("indexers.autodiscovery.placeholders.apiKey"), { target: { value: "key" } })
  fireEvent.click(screen.getByText("indexers.autodiscovery.buttons.discover"))

  const boxes = await screen.findAllByRole("checkbox")
  expect(boxes.map(box => box.getAttribute("aria-checked"))).toEqual(["true", "true", "false"])
  fireEvent.click(screen.getByText("indexers.autodiscovery.buttons.importPlural"))

  expect(await screen.findByText("bad api key")).toBeTruthy()
  expect(onClose).not.toHaveBeenCalled()
  expect(screen.getByLabelText("indexers.autodiscovery.imported")).toBeTruthy()
  expect(screen.getAllByRole("checkbox").map(box => box.getAttribute("aria-checked"))).toEqual(["true", "false"])
  expect(screen.getByText("indexers.autodiscovery.buttons.retry")).toBeTruthy()
  expect(api.createTorznabIndexer).toHaveBeenCalledTimes(2)
})
