/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, waitFor } from "@testing-library/react"
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react"
import { HttpResponse, http } from "msw"
import { beforeEach, describe, expect, it, vi } from "vitest"

import "@/i18n"
import type { TransferBatch } from "@/lib/transfers-api"
import { server } from "@/test/msw/server"

import { TransferBatchToasts } from "./TransferBatchToasts"

const toast = vi.hoisted(() => ({ loading: vi.fn(), success: vi.fn(), warning: vi.fn(), dismiss: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
const navigate = vi.hoisted(() => vi.fn())
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }))
vi.mock("@/lib/boot-defer", () => ({ useBootDeferred: () => true }))
const incognito = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [incognito.on, () => {}] }))

let batches: TransferBatch[]
let boot: number
let failDismiss: number
let stops: string[]
let dismissed: string[]

const batch = (part: Partial<TransferBatch>): TransferBatch => ({
  id: 4, sourceInstanceId: 1, targetInstanceId: 2, total: 300, planned: 120, started: 110, transfers: 70, skipped: [], running: true,
  stopped: false, startedAt: "2026-12-07T10:00:00Z", endedAt: null, ...part,
})

beforeEach(() => {
  vi.clearAllMocks()
  batches = []
  boot = 1
  failDismiss = 0
  incognito.on = false
  stops = []
  dismissed = []
  server.use(
    http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "seedbox" }, { id: 2, name: "homelab" }])),
    http.get("*/api/transfers/batches", () => HttpResponse.json({ boot, batches })),
    http.post("*/api/transfers/batches/:id/stop", ({ params }) => {
      stops.push(String(params.id))
      return new HttpResponse(null, { status: 204 })
    }),
    http.delete("*/api/transfers/batches/:id", ({ params }) => {
      dismissed.push(String(params.id))
      if (failDismiss > 0) {
        failDismiss--
        return HttpResponse.json({ error: "down" }, { status: 500 })
      }
      batches = []
      return new HttpResponse(null, { status: 204 })
    })
  )
})

function renderToasts() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={queryClient}><TransferBatchToasts /></QueryClientProvider>)
  return queryClient
}

function text(node: ReactNode) {
  if (!isValidElement(node) && !Array.isArray(node)) return String(node)
  const view = render(<>{node}</>)
  const html = view.container.innerHTML
  view.unmount()
  return html.replace(/<[^>]+>/g, "|")
}

describe("the message of a Transfer batch", () => {
  it("counts the planned torrents with a Stop button while the batch plans, also after a reload", async () => {
    batches = [batch({})]
    renderToasts()

    await waitFor(() => expect(toast.loading).toHaveBeenCalled())
    const [title, options] = toast.loading.mock.lastCall!
    expect(title).toBe("Planned 120 of 300")
    expect(options).toMatchObject({ id: "transfer-batch-4", duration: Infinity })
    await waitFor(() => expect(toast.loading.mock.lastCall![1].description).toBe("From seedbox to homelab"))
    toast.loading.mock.lastCall![1].action.onClick({ preventDefault: () => {} })
    await waitFor(() => expect(stops).toEqual(["4"]))
  })

  it("ends with the counts and the reasons, and goes away for good when closed or timed out", async () => {
    batches = [batch({ running: false, stopped: true, planned: 290, started: 280, transfers: 180, endedAt: "2026-12-07T10:05:00Z",
      skipped: [
        { kind: "incomplete", reason: "The torrent is not complete.", torrents: 10 },
        { kind: "refused", reason: "Already on the target: homelab has this torrent.", torrents: 2 },
        { kind: "other", reason: "", torrents: 3 },
      ] })]
    renderToasts()

    await waitFor(() => expect(toast.warning).toHaveBeenCalled())
    const [title, options] = toast.warning.mock.lastCall!
    expect(title).toBe("280 torrents started")
    expect(text(options.description)).toBe("|In 180 Transfers||10 skipped: The torrent is not complete.||" +
      "2 skipped: Already on the target: homelab has this torrent.||3 skipped: Other reasons. The qui log names each torrent.||Stopped before 10 torrents|")
    expect(toast.loading).not.toHaveBeenCalled()

    expect(options.duration).toBe(20_000)
    options.action.onClick()
    expect(navigate).toHaveBeenCalledWith({ to: "/transfers" })
    expect(dismissed).toEqual([])
    options.onAutoClose()
    options.onDismiss()
    await waitFor(() => expect(dismissed).toEqual(["4"]))
    await waitFor(() => expect(toast.dismiss).toHaveBeenCalledWith("transfer-batch-4"))
  })

  it("warns when qui restarts before the batch plans each torrent", async () => {
    batches = [batch({})]
    const queryClient = renderToasts()
    await waitFor(() => expect(toast.loading).toHaveBeenCalled())

    batches = []
    boot = 2
    await queryClient.refetchQueries({ queryKey: ["transfers", "batches"] })

    await waitFor(() => expect(toast.warning).toHaveBeenCalled())
    const [title, options] = toast.warning.mock.lastCall!
    expect(title).toBe("qui restarted while it planned the Transfers")
    expect(options).toMatchObject({ id: "transfer-batch-4", duration: Infinity })
    expect(options.description).toBe("Tick the torrents again to start their Transfers.")
    expect(toast.dismiss).not.toHaveBeenCalled()
  })

  it("closes the progress message with no warning when another tab closed the ended batch", async () => {
    batches = [batch({})]
    const queryClient = renderToasts()
    await waitFor(() => expect(toast.loading).toHaveBeenCalled())

    batches = []
    await queryClient.refetchQueries({ queryKey: ["transfers", "batches"] })

    await waitFor(() => expect(toast.dismiss).toHaveBeenCalledWith("transfer-batch-4"))
    expect(toast.warning).not.toHaveBeenCalled()
  })

  it("hides the names in the reasons when incognito mode turns on after the message shows", async () => {
    batches = [batch({ running: false, planned: 300, started: 299, transfers: 299, endedAt: "2026-12-07T10:05:00Z",
      skipped: [{ kind: "refused", reason: "Show.S01.1080p-GRP shares the files of this torrent: it is not complete.", torrents: 1 }] })]
    renderToasts()
    await waitFor(() => expect(toast.success).not.toHaveBeenCalled())
    await waitFor(() => expect(toast.warning).toHaveBeenCalled())
    const description: ReactElement = toast.warning.mock.lastCall![1].description
    const view = render(description)
    expect(view.container.textContent).toContain("Show.S01.1080p-GRP")

    incognito.on = true
    view.rerender(cloneElement(description))

    expect(view.container.textContent).not.toContain("Show.S01.1080p-GRP")
  })

  it("shows an ended batch once while another batch plans, so its 20 s close does not start over", async () => {
    batches = [batch({ id: 5, running: false, planned: 300, started: 300, transfers: 200, endedAt: "2026-12-07T10:05:00Z" }), batch({ sourceInstanceId: 3 })]
    const queryClient = renderToasts()
    await waitFor(() => expect(toast.success).toHaveBeenCalledOnce())

    await queryClient.refetchQueries({ queryKey: ["transfers", "batches"] })
    await queryClient.refetchQueries({ queryKey: ["transfers", "batches"] })

    expect(toast.loading).toHaveBeenCalledTimes(3)
    expect(toast.success).toHaveBeenCalledOnce()
  })

  it("sends the dismiss again when the first one failed", async () => {
    failDismiss = 1
    batches = [batch({ running: false, planned: 300, started: 300, transfers: 200, endedAt: "2026-12-07T10:05:00Z" })]
    renderToasts()
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    const options = toast.success.mock.lastCall![1]

    options.onDismiss()
    await waitFor(() => expect(dismissed).toEqual(["4"]))
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(2))
    toast.success.mock.lastCall![1].onDismiss()

    await waitFor(() => expect(dismissed).toEqual(["4", "4"]))
  })
})
