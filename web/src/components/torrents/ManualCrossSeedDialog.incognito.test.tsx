/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import "@/i18n"
import { api } from "@/lib/api"
import { planted, plantedValuesIn } from "@/test/planted"
import type { ManualAssembleResponse, ManualCrossSeedProposalsResponse } from "@/types"
import { TooltipProvider } from "@/components/ui/tooltip"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ManualCrossSeedDialog } from "./ManualCrossSeedDialog"

const { metadataResult } = vi.hoisted(() => ({
  metadataResult: { data: { categories: { "planted-category": { name: "planted-category", savePath: "/data/planted-path" } }, tags: ["planted-tag"] } },
}))

vi.mock("@/lib/api", () => ({ api: {
  getManualCrossSeedProposals: vi.fn(), checkManualAssemble: vi.fn(),
  applyManualAssemble: vi.fn(), applyManualCrossSeed: vi.fn(),
  listCrossSeedRoutes: vi.fn(), getInstances: vi.fn(),
} }))
vi.mock("@/hooks/useInstanceMetadata", () => ({ useInstanceMetadata: () => metadataResult }))
vi.mock("@/lib/manual-cross-seed", () => ({ fileToBase64: async () => "torrent", overlapPercent: (fraction: number) => Math.round(fraction * 100) }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [true, () => {}] }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))

beforeEach(() => {
  vi.mocked(api.listCrossSeedRoutes).mockResolvedValue([])
  vi.mocked(api.getInstances).mockResolvedValue([])
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

const proposal = { hash: planted.hash, name: planted.name, size: 100, category: planted.category, effectiveSavePath: planted.path, overlapBytes: 100, overlapFraction: 0.25 }
const proposals: ManualCrossSeedProposalsResponse = {
  packMode: true, packEpisodeCount: 4, assemblyUnavailableReason: "", proposalLimit: 14, proposalsTruncated: false,
  sourceName: planted.name, sourceSize: 400, sourceFileCount: 4, defaultTags: [planted.tag], pinnedCategory: planted.category,
  proposals: [proposal, { ...proposal, hash: "fedcba9876543210fedcba9876543210fedcba98", name: `${planted.name}.E02` }],
}
const preview: ManualAssembleResponse = {
  ready: true, applied: false, reason: "", message: planted.message,
  targets: [
    { hash: planted.hash, name: planted.name, reason: "" },
    { hash: "fedcba9876543210fedcba9876543210fedcba98", name: `${planted.name}.E02`, reason: "" },
    { hash: "00112233445566778899aabbccddeeff00112233", name: `${planted.name}.E03`, reason: "layout_mismatch" },
  ],
  matchedEpisodes: 2, totalEpisodes: 4, coverage: 0.5, linkedBytes: 200, missingBytes: 200, destination: planted.path, defaultCategory: planted.category, linkMode: "hardlink",
}

function openDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
  return render(<RouterContextProvider router={router}><QueryClientProvider client={client}><TooltipProvider><ManualCrossSeedDialog instanceId={1} open onOpenChange={() => {}} initialFile={new File(["torrent"], "pack.torrent")} /></TooltipProvider></QueryClientProvider></RouterContextProvider>)
}

function labelText() {
  return [...document.querySelectorAll("[aria-label]")].map(element => element.getAttribute("aria-label")).join(" ")
}

function toastText() {
  return JSON.stringify([vi.mocked(toast.success).mock.calls, vi.mocked(toast.warning).mock.calls, vi.mocked(toast.error).mock.calls])
}

it("shows no planted torrent name, category, tag or path on a season pack, nor in the toast of a dropped episode", async () => {
  vi.mocked(api.getManualCrossSeedProposals).mockResolvedValue(proposals)
  vi.mocked(api.checkManualAssemble).mockResolvedValue(preview)
  vi.mocked(api.applyManualAssemble).mockResolvedValue({ ...preview, applied: true, targets: preview.targets.map(target => ({ ...target, reason: "layout_mismatch" })) })
  openDialog()

  await waitFor(() => expect(screen.getByRole("button", { name: "Add cross-seed" }).hasAttribute("disabled")).toBe(false))
  expect(plantedValuesIn(document.body.textContent)).toEqual([])
  expect(plantedValuesIn(labelText())).toEqual([])

  fireEvent.click(screen.getByRole("button", { name: "Add cross-seed" }))
  await waitFor(() => expect(api.applyManualAssemble).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1))
  expect(plantedValuesIn(toastText())).toEqual([])
})

it("shows no planted torrent name or path on one match, nor its failure message in the toast", async () => {
  vi.mocked(api.getManualCrossSeedProposals).mockResolvedValue({ ...proposals, packMode: false, pinnedCategory: "" })
  vi.mocked(api.applyManualCrossSeed).mockResolvedValue({ success: false, results: [{ instanceId: 1, instanceName: "lib", success: false, status: "failed", class: "failed", message: planted.message }] })
  openDialog()

  await waitFor(() => expect(screen.getByRole("button", { name: "Add cross-seed" }).hasAttribute("disabled")).toBe(false))
  expect(plantedValuesIn(document.body.textContent)).toEqual([])
  expect(plantedValuesIn(labelText())).toEqual([])

  fireEvent.click(screen.getByRole("button", { name: "Add cross-seed" }))
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
  expect(plantedValuesIn(toastText())).toEqual([])
})

it("hides the backend error when the proposals fail to load", async () => {
  vi.mocked(api.getManualCrossSeedProposals).mockRejectedValue(new Error(`torrent ${planted.hash} not found`))
  openDialog()

  expect(await screen.findByText("Hidden in incognito mode")).toBeTruthy()
  expect(plantedValuesIn(document.body.textContent)).toEqual([])
})
