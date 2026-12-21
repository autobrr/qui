/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import type { ManualAssembleResponse, ManualCrossSeedProposalsResponse } from "@/types"
import { TooltipProvider } from "@/components/ui/tooltip"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router"
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ManualCrossSeedDialog } from "./ManualCrossSeedDialog"
import "@/i18n"

const { metadataResult, translationResult } = vi.hoisted(() => ({
  metadataResult: { data: undefined },
  translationResult: { t: (key: string, opts?: { instance?: string; message?: string }) => opts?.instance ?? opts?.message ? `${key}:${opts.instance ?? opts.message}` : key },
}))

vi.mock("@/lib/api", () => ({ api: {
  getManualCrossSeedProposals: vi.fn(), checkManualAssemble: vi.fn(),
  applyManualAssemble: vi.fn(), applyManualCrossSeed: vi.fn(),
  listCrossSeedRoutes: vi.fn(), getInstances: vi.fn(),
} }))
vi.mock("@/hooks/useInstanceMetadata", () => ({ useInstanceMetadata: () => metadataResult }))
vi.mock("@/lib/manual-cross-seed", () => ({ fileToBase64: (file: File) => file.text(), overlapPercent: (fraction: number) => Math.round(fraction * 100) }))
vi.mock("react-i18next", async (importOriginal) => ({ ...await importOriginal<typeof import("react-i18next")>(), useTranslation: () => translationResult }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))

beforeEach(() => {
  vi.mocked(api.listCrossSeedRoutes).mockResolvedValue([])
  vi.mocked(api.getInstances).mockResolvedValue([])
})
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.restoreAllMocks() })

function mockRoute() {
  vi.mocked(api.listCrossSeedRoutes).mockResolvedValue([{ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [] }])
  vi.mocked(api.getInstances).mockResolvedValue([{ id: 1, name: "lib" }, { id: 2, name: "seeds" }] as Awaited<ReturnType<typeof api.getInstances>>)
}

const proposals: ManualCrossSeedProposalsResponse = {
  packMode: true, packEpisodeCount: 4, assemblyUnavailableReason: "", proposalLimit: 14, proposalsTruncated: false,
  sourceName: "Cedar.Harbor.S01", sourceSize: 400, sourceFileCount: 4, defaultTags: ["cross-seed"], pinnedCategory: "pinned",
  proposals: [1, 2].map(i => ({ hash: `e${i}`, name: `Cedar Harbor episode ${i}`, size: 100, category: "tv", effectiveSavePath: "/old-path", overlapBytes: 100, overlapFraction: 0.25 })),
}
const preview: ManualAssembleResponse = {
  ready: true, applied: false, reason: "", message: "", targets: proposals.proposals.map(p => ({ hash: p.hash, name: p.name, reason: "" })),
  matchedEpisodes: 2, totalEpisodes: 4, coverage: 0.5, linkedBytes: 200, missingBytes: 200, destination: "/links/local", defaultCategory: "pack", linkMode: "hardlink",
}

const singleProposals: ManualCrossSeedProposalsResponse = { ...proposals, packMode: false, pinnedCategory: "" }

function openDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
  return render(<RouterContextProvider router={router}><QueryClientProvider client={client}><TooltipProvider><ManualCrossSeedDialog instanceId={1} open onOpenChange={() => {}} initialFile={new File(["torrent"], "pack.torrent")} /></TooltipProvider></QueryClientProvider></RouterContextProvider>)
}

it.each(["unsafe_piece_boundary", "layout_mismatch"])("explains %s and links only piece boundary failures to Rules", async reason => {
  vi.mocked(api.getManualCrossSeedProposals).mockResolvedValue(proposals)
  vi.mocked(api.checkManualAssemble).mockResolvedValue({ ...preview, ready: false, reason })
  const ui = openDialog()
  await waitFor(() => expect(ui.getByText(`manualCrossSeed.pack.reasons.${reason}`)).toBeTruthy())
  expect(ui.getByRole("button", { name: "manualCrossSeed.apply" }).hasAttribute("disabled")).toBe(true)
  const link = ui.queryByRole("link", { name: "manualCrossSeed.pack.reviewRules" })
  if (reason === "unsafe_piece_boundary") {
    expect(link?.getAttribute("href")).toBe("/cross-seed?tab=matching")
  } else {
    expect(link).toBeNull()
  }
})

it("waits for the current preview and applies the selected set with editable category and tags", async () => {
  vi.mocked(api.getManualCrossSeedProposals).mockResolvedValue(proposals)
  let finishCheck: (response: ManualAssembleResponse) => void = () => {}
  vi.mocked(api.checkManualAssemble).mockImplementation(req => req.targetHashes.length === 0
    ? Promise.resolve(preview)
    : new Promise(resolve => { finishCheck = resolve }))
  vi.mocked(api.applyManualAssemble).mockResolvedValue({ ...preview, applied: true })
  const ui = openDialog()
  await waitFor(() => expect(api.checkManualAssemble).toHaveBeenCalledTimes(2))
  expect(ui.getByRole("button", { name: "manualCrossSeed.apply" }).hasAttribute("disabled")).toBe(true)
  finishCheck(preview)
  await waitFor(() => expect(ui.getByText("/links/local")).toBeTruthy())
  expect(ui.queryByText("/old-path")).toBeNull()
  expect(ui.getByRole("combobox").hasAttribute("disabled")).toBe(false)
  fireEvent.click(ui.getByLabelText("manualCrossSeed.tags"))
  fireEvent.change(ui.getByPlaceholderText("addTorrentDialog.options.tagsPlaceholder"), { target: { value: "chosen" } })
  fireEvent.keyDown(ui.getByPlaceholderText("addTorrentDialog.options.tagsPlaceholder"), { key: "Enter" })
  fireEvent.click(ui.getByRole("button", { name: "manualCrossSeed.apply" }))
  await waitFor(() => expect(api.applyManualAssemble).toHaveBeenCalledWith({ instanceId: 1, torrentData: "torrent", targetHashes: ["e1", "e2"], category: "pack", tags: ["cross-seed", "chosen"] }))
  expect(api.applyManualCrossSeed).not.toHaveBeenCalled()
})

it("uses the original apply for one target and permits clearing a pack selection", async () => {
  vi.mocked(api.getManualCrossSeedProposals).mockResolvedValue(proposals)
  vi.mocked(api.checkManualAssemble).mockResolvedValue({ ...preview, targets: [preview.targets[0]] })
  vi.mocked(api.applyManualCrossSeed).mockResolvedValue({ success: true, results: [] })
  const ui = openDialog()
  await waitFor(() => expect((ui.getByRole("checkbox", { name: proposals.proposals[0].name }) as HTMLInputElement).checked).toBe(true))
  expect(ui.getByText("/old-path")).toBeTruthy()
  fireEvent.click(ui.getByRole("checkbox", { name: proposals.proposals[0].name }))
  expect(ui.getByRole("button", { name: "manualCrossSeed.apply" }).hasAttribute("disabled")).toBe(true)
  fireEvent.click(ui.getByRole("checkbox", { name: proposals.proposals[1].name }))
  fireEvent.click(ui.getByRole("button", { name: "manualCrossSeed.apply" }))
  await waitFor(() => expect(api.applyManualCrossSeed).toHaveBeenCalledWith({ instanceId: 1, torrentData: "torrent", targetHash: "e2", category: "pinned", tags: ["cross-seed"] }))
  expect(api.applyManualAssemble).not.toHaveBeenCalled()
})

it("shows disabled pack checkboxes with a reason while retaining single-target selection", async () => {
  vi.mocked(api.getManualCrossSeedProposals).mockResolvedValue({ ...proposals, assemblyUnavailableReason: "no_link_mode" })
  vi.mocked(api.checkManualAssemble).mockResolvedValue({ ...preview, ready: false, targets: [], reason: "no_link_mode" })
  const ui = openDialog()
  await waitFor(() => expect(ui.getAllByRole("checkbox")).toHaveLength(2))
  expect(ui.getAllByRole("checkbox").every(box => box.hasAttribute("disabled"))).toBe(true)
  expect(ui.getByText("manualCrossSeed.pack.reasons.no_link_mode")).toBeTruthy()
  expect(ui.getByRole("button", { name: "manualCrossSeed.apply" }).hasAttribute("disabled")).toBe(false)
})

it("says where a routed Manual match goes and refreshes the torrent list of the Cross-seed instance", async () => {
  mockRoute()
  const invalidate = vi.spyOn(QueryClient.prototype, "invalidateQueries")
  vi.mocked(api.getManualCrossSeedProposals).mockResolvedValue(singleProposals)
  vi.mocked(api.applyManualCrossSeed).mockResolvedValue({ success: true, results: [{ instanceId: 1, instanceName: "lib", success: true, status: "added_hardlink", class: "added", crossSeedInstanceId: 2, crossSeedInstanceName: "seeds" }] })
  const ui = openDialog()

  await waitFor(() => expect(ui.getByText("manualCrossSeed.routedTo:seeds")).toBeTruthy())
  fireEvent.click(ui.getByRole("button", { name: "manualCrossSeed.apply" }))

  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["torrents-list", 2] }), { timeout: 2000 })
})

it("refreshes the source list when the result is not routed, also with a cached route", async () => {
  mockRoute()
  const invalidate = vi.spyOn(QueryClient.prototype, "invalidateQueries")
  vi.mocked(api.getManualCrossSeedProposals).mockResolvedValue(singleProposals)
  vi.mocked(api.applyManualCrossSeed).mockResolvedValue({ success: true, results: [{ instanceId: 1, instanceName: "lib", success: true, status: "added_hardlink", class: "added" }] })
  const ui = openDialog()

  await waitFor(() => expect(ui.getByText("manualCrossSeed.routedTo:seeds")).toBeTruthy())
  fireEvent.click(ui.getByRole("button", { name: "manualCrossSeed.apply" }))

  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["torrents-list", 1] }), { timeout: 2000 })
  expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ["torrents-list", 2] })
})

it("refreshes every torrent list after an assembly, also when the route request failed", async () => {
  vi.mocked(api.listCrossSeedRoutes).mockRejectedValue(new Error("offline"))
  const invalidate = vi.spyOn(QueryClient.prototype, "invalidateQueries")
  vi.mocked(api.getManualCrossSeedProposals).mockResolvedValue(proposals)
  vi.mocked(api.checkManualAssemble).mockResolvedValue(preview)
  vi.mocked(api.applyManualAssemble).mockResolvedValue({ ...preview, applied: true })
  const ui = openDialog()

  await waitFor(() => expect(ui.getByRole("button", { name: "manualCrossSeed.apply" }).hasAttribute("disabled")).toBe(false))
  fireEvent.click(ui.getByRole("button", { name: "manualCrossSeed.apply" }))

  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["torrents-list"] }), { timeout: 2000 })
})

it("says where a routed season pack assembly goes", async () => {
  mockRoute()
  vi.mocked(api.getManualCrossSeedProposals).mockResolvedValue(proposals)
  vi.mocked(api.checkManualAssemble).mockResolvedValue({ ...preview, destination: "/seeds-data/pack" })
  const ui = openDialog()

  await waitFor(() => expect(ui.getByText("/seeds-data/pack")).toBeTruthy())
  expect(ui.getByText("manualCrossSeed.routedTo:seeds")).toBeTruthy()
})

it("shows no routed note for an instance without a route", async () => {
  vi.mocked(api.getManualCrossSeedProposals).mockResolvedValue(singleProposals)
  const ui = openDialog()

  await waitFor(() => expect(ui.getByText("/old-path")).toBeTruthy())
  expect(ui.queryByText(/manualCrossSeed\.routedTo/)).toBeNull()
})

it("labels a failed routed Manual match in the toast", async () => {
  mockRoute()
  vi.mocked(api.getManualCrossSeedProposals).mockResolvedValue(singleProposals)
  vi.mocked(api.applyManualCrossSeed).mockResolvedValue({ success: false, results: [{
    instanceId: 1, instanceName: "lib", success: false, status: "crossseed_instance_cannot_see_data", class: "failed",
    message: "backend detail", crossSeedInstanceId: 2, crossSeedInstanceName: "seeds",
  }] })
  const ui = openDialog()
  await waitFor(() => expect(ui.getByText("/old-path")).toBeTruthy())

  fireEvent.click(ui.getByRole("button", { name: "manualCrossSeed.apply" }))

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("manualCrossSeed.applyFailed:crossseed:routeStatus.cannotSeeData", { description: "backend detail" }))
})

it("labels a routed assembly reason", async () => {
  mockRoute()
  vi.mocked(api.getManualCrossSeedProposals).mockResolvedValue(proposals)
  vi.mocked(api.checkManualAssemble).mockResolvedValue({ ...preview, ready: false, reason: "crossseed_instance_unavailable" })
  const ui = openDialog()

  await waitFor(() => expect(ui.getByText("crossseed:routeStatus.unavailable")).toBeTruthy())
})

it("names the torrent it was opened on before a .torrent file is picked", () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
  const ui = render(
    <RouterContextProvider router={router}>
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ManualCrossSeedDialog instanceId={1} open onOpenChange={() => {}} preselectedTarget={{ hash: "e1", name: "Cedar Harbor episode 1" }} />
        </TooltipProvider>
      </QueryClientProvider>
    </RouterContextProvider>
  )

  expect(ui.getByText("manualCrossSeed.targetLabel")).toBeTruthy()
  expect(ui.getByText("Cedar Harbor episode 1")).toBeTruthy()
  expect(ui.getByRole("button", { name: "manualCrossSeed.apply" }).hasAttribute("disabled")).toBe(true)
  expect(api.getManualCrossSeedProposals).not.toHaveBeenCalled()
})

it("sends the bytes of a new file that has the name, size, and date of the last one", async () => {
  vi.mocked(api.getManualCrossSeedProposals).mockResolvedValue(singleProposals)
  vi.mocked(api.applyManualCrossSeed).mockResolvedValue({ success: true, results: [] })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
  const dialog = (open: boolean, file: File | null) => (
    <RouterContextProvider router={router}>
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ManualCrossSeedDialog instanceId={1} open={open} onOpenChange={() => {}} initialFile={file} />
        </TooltipProvider>
      </QueryClientProvider>
    </RouterContextProvider>
  )
  const ui = render(dialog(true, new File(["first"], "pack.torrent", { lastModified: 1 })))
  await waitFor(() => expect(ui.getByRole("button", { name: "manualCrossSeed.apply" }).hasAttribute("disabled")).toBe(false))
  ui.rerender(dialog(false, null))
  ui.rerender(dialog(true, new File(["other"], "pack.torrent", { lastModified: 1 })))
  await waitFor(() => expect(ui.getByRole("button", { name: "manualCrossSeed.apply" }).hasAttribute("disabled")).toBe(false))
  fireEvent.click(ui.getByRole("button", { name: "manualCrossSeed.apply" }))
  await waitFor(() => expect(api.applyManualCrossSeed).toHaveBeenCalledWith(expect.objectContaining({ torrentData: "other" })))
})
