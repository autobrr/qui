/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, waitFor } from "@testing-library/react"
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react"
import { HttpResponse, http } from "msw"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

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
let failIds: Set<string>
let stops: string[]
let dismissed: string[]
let reads: number
let listed: number[] | null
let late: Promise<void> | null

const batch = (part: Partial<TransferBatch>): TransferBatch => ({
  id: 4, sourceInstanceId: 1, targetInstanceId: 2, total: 300, planned: 120, started: 110, transfers: 70, skipped: [], running: true,
  stopped: false, startedAt: "2026-12-07T10:00:00Z", endedAt: null, ...part,
})

beforeEach(() => {
  vi.clearAllMocks()
  batches = []
  boot = 1
  failDismiss = 0
  failIds = new Set()
  incognito.on = false
  stops = []
  dismissed = []
  reads = 0
  listed = null
  late = null
  server.use(
    http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "seedbox" }, { id: 2, name: "homelab" }])),
    http.get("*/api/transfers/batches", async () => {
      reads++
      const answer = { boot, batches }
      const wait = late
      late = null
      await wait
      return HttpResponse.json(answer)
    }),
    http.get("*/api/transfers", () => HttpResponse.json({
      rows: [], batchIds: listed ?? batches.map(b => b.id), counts: { active: 0, waiting: 0, finished: 0, failed: 0 },
    })),
    http.post("*/api/transfers/batches/:id/stop", ({ params }) => {
      stops.push(String(params.id))
      return new HttpResponse(null, { status: 204 })
    }),
    http.delete("*/api/transfers/batches/:id", ({ params }) => {
      dismissed.push(String(params.id))
      if (failIds.has(String(params.id))) {
        failIds.delete(String(params.id))
        return HttpResponse.json({ error: "down" }, { status: 500 })
      }
      if (failDismiss > 0) {
        failDismiss--
        return HttpResponse.json({ error: "down" }, { status: 500 })
      }
      batches = batches.filter(b => String(b.id) !== String(params.id))
      return new HttpResponse(null, { status: 204 })
    })
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderToasts(staleTime = 0) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime } } })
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
    expect(options).toMatchObject({ id: "transfer-batch-4", duration: Infinity, toasterId: "above-bottom-bar" })
    await waitFor(() => expect(toast.loading.mock.lastCall![1].description).toBe("From seedbox to homelab"))
    toast.loading.mock.lastCall![1].action.onClick({ preventDefault: () => {} })
    await waitFor(() => expect(stops).toEqual(["4"]))
  })

  it("ends with the counts and the reasons, stays until the user closes it, and then goes away for good", async () => {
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

    expect(options).toMatchObject({ duration: Infinity, toasterId: "above-bottom-bar" })
    expect(options.onAutoClose).toBeUndefined()
    options.action.onClick()
    expect(navigate).toHaveBeenCalledWith({ to: "/transfers" })
    expect(dismissed).toEqual([])
    options.onDismiss()
    options.onDismiss()
    await waitFor(() => expect(dismissed).toEqual(["4"]))
    await waitFor(() => expect(toast.dismiss).toHaveBeenCalledWith("transfer-batch-4"))
  })

  it("leaves the batch messages with the other messages of the app where no bottom bar shows", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(min-width: 1024px)", media: query, addEventListener: () => {}, removeEventListener: () => {},
    }))
    batches = [batch({})]
    renderToasts()

    await waitFor(() => expect(toast.loading).toHaveBeenCalled())
    expect(toast.loading.mock.lastCall![1].toasterId).toBeUndefined()
  })

  it("moves the last message to the stack of the width when the window narrows or widens past the desktop width", async () => {
    let wide = true
    const listeners = new Set<() => void>()
    vi.stubGlobal("matchMedia", (query: string) => ({
      get matches() { return query === "(min-width: 1024px)" && wide },
      media: query, addEventListener: (_: string, listener: () => void) => listeners.add(listener), removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    }))
    batches = [batch({ running: false, endedAt: "2026-12-07T10:05:00Z" })]
    renderToasts(5000)
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(toast.success.mock.lastCall![1].toasterId).toBeUndefined()

    wide = false
    act(() => listeners.forEach(listener => listener()))

    await waitFor(() => expect(toast.success.mock.lastCall![1]).toMatchObject({ id: "transfer-batch-4", toasterId: "above-bottom-bar" }))

    wide = true
    act(() => listeners.forEach(listener => listener()))

    await waitFor(() => expect(toast.success.mock.lastCall![1].toasterId).toBeUndefined())
    expect(toast.success).toHaveBeenCalledTimes(3)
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

  it("shows an ended batch once while another batch plans", async () => {
    batches = [batch({ id: 5, running: false, planned: 300, started: 300, transfers: 200, endedAt: "2026-12-07T10:05:00Z" }), batch({ sourceInstanceId: 3 })]
    const queryClient = renderToasts()
    await waitFor(() => expect(toast.success).toHaveBeenCalledOnce())

    await queryClient.refetchQueries({ queryKey: ["transfers", "batches"] })
    await queryClient.refetchQueries({ queryKey: ["transfers", "batches"] })

    expect(toast.loading).toHaveBeenCalledTimes(3)
    expect(toast.success).toHaveBeenCalledOnce()
  })

  it("shows a batch that another tab started on a page that sat idle, from the Transfers list that the nav reads", async () => {
    const queryClient = renderToasts()
    await waitFor(() => expect(reads).toBe(1))

    batches = [batch({})]
    await queryClient.refetchQueries({ queryKey: ["transfers", "list"] })

    await waitFor(() => expect(toast.loading).toHaveBeenCalled())
    expect(toast.loading.mock.lastCall![1]).toMatchObject({ id: "transfer-batch-4" })
  })

  it("reads the batches no more while the Transfers list names no new batch", async () => {
    batches = [batch({ running: false, planned: 300, started: 300, transfers: 200, endedAt: "2026-12-07T10:05:00Z" })]
    const queryClient = renderToasts()
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    const before = reads

    await queryClient.refetchQueries({ queryKey: ["transfers", "list"] })
    await queryClient.refetchQueries({ queryKey: ["transfers", "list"] })

    expect(reads).toBe(before)
  })

  it("shows an ended batch again when its dismiss failed while another dismiss was on its way", async () => {
    const ended = { running: false, planned: 300, started: 300, transfers: 200, endedAt: "2026-12-07T10:05:00Z" }
    batches = [batch({ ...ended, id: 4 }), batch({ ...ended, id: 5, sourceInstanceId: 3 })]
    failIds.add("4")
    renderToasts()
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(2))
    const options = (id: string) => toast.success.mock.calls.find(([, o]) => o.id === id)![1]

    options("transfer-batch-4").onDismiss()
    options("transfer-batch-5").onDismiss()

    await waitFor(() => expect([...dismissed].sort()).toEqual(["4", "5"]))
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(3))
    expect(toast.success.mock.lastCall![1]).toMatchObject({ id: "transfer-batch-4" })
  })

  it("keeps the last message of an ended batch when an older answer that still plans arrives late", async () => {
    let release = () => {}
    late = new Promise(resolve => { release = resolve })
    listed = []
    batches = [batch({})]
    const queryClient = renderToasts()
    await waitFor(() => expect(reads).toBe(1))

    listed = null
    batches = [batch({ running: false, planned: 300, started: 300, transfers: 200, endedAt: "2026-12-07T10:05:00Z" })]
    await queryClient.refetchQueries({ queryKey: ["transfers", "list"] })
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    release()
    await waitFor(() => expect(queryClient.isFetching()).toBe(0))

    expect(toast.loading).not.toHaveBeenCalled()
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
