/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { _resetClientSettingsForTests, applyServerSettings, seedAndMarkReady } from "@/lib/client-settings"
import { useIncognito } from "@/lib/incognito"
import type { TransferDetail, TransferList, TransferRow } from "@/lib/transfers-api"
import { server } from "@/test/msw/server"

import { TransfersTab } from "./TransfersTab"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const screenSize = vi.hoisted(() => ({ phone: false }))
vi.mock("@/hooks/useMediaQuery", () => ({
  SIDEWAYS_PHONE_QUERY: "sideways",
  useIsPhone: () => screenSize.phone,
  useIsMobile: () => screenSize.phone,
  useMediaQuery: () => false,
}))

const incognito = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [incognito.on, () => {}] }))

function fakeName(hash: string): string {
  return renderHook(() => useIncognito()).result.current.torrentName({ hash, name: "" })
}

const finished = "2026-11-17T11:00:00Z"

function row(edit: Partial<TransferRow>): TransferRow {
  return {
    id: 1, kind: "transfer", way: "sftp", state: "waiting", startedBy: "user", ruleId: null, ruleName: "",
    sourceInstanceId: 1, targetInstanceId: 2, hash: "aaaa", name: "Show.S01.1080p-GRP", torrents: 1, size: 0,
    after: "removeWithFiles", leaveStopped: false, retryAt: null, failureClass: "", failureReason: "",
    createdAt: "2026-11-17T10:00:00Z", finishedAt: null, hints: [], progress: null,
    ...edit,
  }
}

const copying = row({
  id: 1, name: "Show.S01.1080p-GRP", state: "copying", torrents: 3, size: 1024 * 1024 * 1024,
  progress: { done: 512 * 1024 * 1024, total: 1024 * 1024 * 1024, speed: 1024 * 1024 },
})
const failed = row({
  id: 2, name: "Film.2019.2160p-ABC", state: "failed", way: "bittorrent", startedBy: "rule", ruleId: 7, ruleName: "Move old seeds",
  failureClass: "permanent", failureReason: "A file on the target does not match.", finishedAt: finished,
  hints: [{ kind: "tcpAndUtp", instanceId: 2 }],
})
const exported = row({ id: 3, kind: "export", way: "", name: "Album.2020.FLAC-XYZ", state: "done", finishedAt: finished, startedBy: "rule", ruleId: 9 })
const waitingRetry = row({ id: 4, name: "Doc.2018.720p-QRS", state: "failed", failureClass: "temporary",
  failureReason: "homelab does not answer.", retryAt: "2099-01-01T00:00:00Z" })

const counts = { active: 1, waiting: 0, finished: 1, failed: 2 }
let requests: string[]

function listOf(filter: string | null): TransferList {
  const rows = [copying, failed, exported, waitingRetry]
  const chip = { copying: "active", failed: "failed", done: "finished" } as Record<string, string>
  return { rows: filter ? rows.filter(r => chip[r.state] === filter) : rows, counts }
}

const detail: TransferDetail = {
  ...failed,
  steps: [
    { name: "start", at: "2026-11-17T10:00:00Z", detail: "" },
    { name: "names", at: "2026-11-17T10:00:04Z", detail: "[[\"Film.2019.2160p-ABC.mkv\"]]" },
    { name: "pass by BitTorrent", at: "2026-11-17T10:00:05Z", detail: "" },
    { name: "teleport", at: "2026-11-17T10:00:06Z", detail: "" },
    { name: "failed", at: "2026-11-17T10:00:07Z", detail: "" },
  ],
  log: [{ at: "2026-11-17T10:00:05Z", message: "Passing 70 B by a Transfer torrent from seedbox to homelab." }],
  members: [{ hash: "bbbb", name: "Film.2019.2160p-ABC", targetInstanceId: 2, savePath: "/srv/movies", category: "", tags: [] }],
}

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
  requests = []
  server.use(
    http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "seedbox" }, { id: 2, name: "homelab" }])),
    http.get("*/api/transfers", ({ request }) => {
      const filter = new URL(request.url).searchParams.get("filter")
      requests.push(`GET /api/transfers${filter ? `?filter=${filter}` : ""}`)
      return HttpResponse.json(listOf(filter))
    }),
    http.get("*/api/transfers/:id", () => HttpResponse.json(detail)),
    http.post("*/api/transfers/:id/retry", ({ params }) => {
      requests.push(`POST /api/transfers/${params.id}/retry`)
      return HttpResponse.json({ id: 10 }, { status: 202 })
    }),
    http.post("*/api/transfers/:id/cancel", ({ params }) => {
      requests.push(`POST /api/transfers/${params.id}/cancel`)
      return new HttpResponse(null, { status: 202 })
    }),
    http.delete("*/api/transfers/:id", ({ params }) => {
      requests.push(`DELETE /api/transfers/${params.id}`)
      return new HttpResponse(null, { status: 204 })
    })
  )
})

afterEach(() => {
  screenSize.phone = false
  incognito.on = false
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

function renderTab(pageSize?: number) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <TransfersTab pageSize={pageSize} />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

async function rowOf(name: string): Promise<HTMLElement> {
  const cell = await screen.findByText(name)
  const tr = cell.closest("tr")
  if (!tr) throw new Error(`no row of ${name}`)
  return tr
}

const buttonNames = (tr: HTMLElement) => within(tr).queryAllByRole("button").map(button => button.getAttribute("aria-label"))

async function openDetails(name: string): Promise<HTMLElement> {
  const tr = await rowOf(name)
  if (screenSize.phone) {
    fireEvent.pointerDown(within(tr).getByRole("button", { name: "More actions" }), { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByRole("menuitem", { name: "Details" }))
  } else {
    fireEvent.click(within(tr).getByRole("button", { name: "Details" }))
  }
  const dialog = await screen.findByRole("dialog")
  await within(dialog).findByRole("tablist")
  return dialog
}

const openTab = (dialog: HTMLElement, name: RegExp) => fireEvent.mouseDown(within(dialog).getByRole("tab", { name }), { button: 0 })
const selectedTab = (dialog: HTMLElement) => within(dialog).getByRole("tab", { selected: true }).textContent
const selectionBar = () => screen.queryByRole("region", { name: "Selected rows" })
const tick = async (name: string, shiftKey = false) => fireEvent.click(within(await rowOf(name)).getByRole("checkbox"), { shiftKey })

function answerBulk(result: { done: number; skipped: number; failed: number; reasons: string[] }) {
  server.use(http.post("*/api/transfers/bulk", async ({ request }) => {
    requests.push(`POST /api/transfers/bulk ${JSON.stringify(await request.json())}`)
    return HttpResponse.json(result)
  }))
}

const stepLabels = (dialog: HTMLElement) =>
  within(within(dialog).getByRole("tabpanel")).getAllByRole("listitem").map(item => item.querySelector("div > span")?.textContent)

function serveWaitingAndFailed(waiting = 12, failed = 7) {
  const counts = { active: 0, waiting, finished: 0, failed }
  server.use(http.get("*/api/transfers", ({ request }) => {
    const query = new URL(request.url).searchParams
    const offset = Number(query.get("offset"))
    const filter = query.get("filter") ?? "all"
    requests.push(`GET /api/transfers?${query}`)
    const state = filter === "failed" ? "failed" : "waiting"
    const total = filter === "failed" ? counts.failed : counts.waiting + counts.failed
    const rows = Array.from({ length: Math.min(5, total - offset) }, (_, i) =>
      row({ id: (filter === "failed" ? 995 : 1000) - offset - i, state, hash: `${filter}${offset + i}`, name: `Built.${filter}.E${offset + i + 1}.1080p-GRP` }))
    return HttpResponse.json({ rows, counts })
  }))
}

async function tickTwoRowsOnPageTwo() {
  renderTab(5)
  const pages = await screen.findByRole("navigation", { name: "Pages of the list" })
  fireEvent.click(within(pages).getByRole("button", { name: "Next" }))
  await tick("Built.all.E6.1080p-GRP")
  await tick("Built.all.E7.1080p-GRP")
  expect(within(selectionBar()!).getByText("2 selected")).toBeTruthy()
}

async function expectFirstFailedPageWithNoTicks() {
  await screen.findByText("Built.failed.E1.1080p-GRP")
  expect(requests).toContain("GET /api/transfers?limit=5&offset=0&filter=failed")
  expect(within(screen.getByRole("navigation", { name: "Pages of the list" })).getByText("1–5 of 7")).toBeTruthy()
  expect(selectionBar()).toBeNull()
  expect(screen.getAllByRole("checkbox").map(box => box.getAttribute("data-state"))).toEqual(Array(6).fill("unchecked"))
}

describe("the Transfers tab", () => {
  it("shows each row with what it allows, and lists the rows of a filter, with the count of each filter", async () => {
    renderTab()
    const tr = await rowOf("Show.S01.1080p-GRP")
    const text = tr.textContent ?? ""
    expect(text).toContain("+2 cross-seeds")
    expect(text).toContain("seedbox → homelab")
    expect(text).toContain("Copy over SFTP")
    expect(text).toContain("50% · 512 MiB of 1 GiB · 1 MiB/s · 8m left")
    expect(text).toContain("Copying")
    expect(text).toContain("By you")
    expect(buttonNames(tr)).toEqual(["Details", "Cancel"])
    expect(within(tr).getAllByText("1 GiB")).toHaveLength(2)

    const failedRow = await rowOf("Film.2019.2160p-ABC")
    expect(within(failedRow).queryAllByText(/iB$/)).toEqual([])
    expect(failedRow.textContent).toContain("A file on the target does not match.")
    expect(failedRow.textContent).toContain("By rule Move old seeds")
    expect(failedRow.textContent).toContain("homelab uses qBittorrent's default \"TCP and μTP\"")
    expect(buttonNames(failedRow)).toEqual(["Details", "Retry", "Remove"])

    const exportRow = await rowOf("Album.2020.FLAC-XYZ")
    expect(exportRow.textContent).toContain("Export")
    expect(exportRow.textContent).toContain("By a rule that is gone")
    expect(exportRow.textContent).not.toContain("Unknown way")
    expect(buttonNames(exportRow)).toEqual(["Details", "Remove"])

    const retryRow = await rowOf("Doc.2018.720p-QRS")
    expect(retryRow.textContent).toMatch(/Retry in \d+ years?/)
    expect(buttonNames(retryRow)).toEqual(["Details", "Retry", "Cancel"])

    const filters = within(screen.getByRole("tablist", { name: "Show" })).getAllByRole("tab").map(filter => filter.textContent)
    expect(filters).toEqual(["All 4", "Active 1", "Waiting 0", "Finished 1", "Failed 2"])

    const failedFilter = screen.getByRole("tab", { name: /^Failed/ })
    fireEvent.mouseDown(failedFilter, { button: 0 })
    await waitFor(() => expect(screen.queryByText("Show.S01.1080p-GRP")).toBeNull())
    expect(screen.getByText("Film.2019.2160p-ABC")).toBeTruthy()
    expect(requests).toContain("GET /api/transfers?filter=failed")
    expect(failedFilter.getAttribute("aria-selected")).toBe("true")
  })

  it("splits a long list into pages, and keeps the counts of every row", async () => {
    const long = { active: 0, waiting: 12, finished: 0, failed: 0 }
    server.use(http.get("*/api/transfers", ({ request }) => {
      const query = new URL(request.url).searchParams
      const offset = Number(query.get("offset"))
      requests.push(`GET /api/transfers?${query}`)
      const rows = Array.from({ length: Math.min(5, long.waiting - offset) }, (_, i) =>
        row({ id: 1000 - offset - i, hash: `h${offset + i}`, name: `Built.Show.E${offset + i + 1}.1080p-GRP` }))
      return HttpResponse.json({ rows, counts: long })
    }))
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    try {
      renderTab(5)
      const pages = await screen.findByRole("navigation", { name: "Pages of the list" })
      const previous = within(pages).getByRole("button", { name: "Previous" })
      const next = within(pages).getByRole("button", { name: "Next" })
      expect(within(pages).getByText("1–5 of 12")).toBeTruthy()
      expect(previous.hasAttribute("disabled")).toBe(true)
      expect(screen.getByText("Built.Show.E1.1080p-GRP")).toBeTruthy()

      fireEvent.click(next)
      await screen.findByText("Built.Show.E6.1080p-GRP")
      expect(within(pages).getByText("6–10 of 12")).toBeTruthy()
      expect(requests).toContain("GET /api/transfers?limit=5&offset=5")
      expect(scrollIntoView).toHaveBeenCalled()

      fireEvent.click(next)
      await screen.findByText("Built.Show.E12.1080p-GRP")
      expect(within(pages).getByText("11–12 of 12")).toBeTruthy()
      expect(next.hasAttribute("disabled")).toBe(true)

      fireEvent.mouseDown(screen.getByRole("tab", { name: /^Waiting/ }), { button: 0 })
      await waitFor(() => expect(requests).toContain("GET /api/transfers?limit=5&offset=0&filter=waiting"))
      expect(await within(pages).findByText("1–5 of 12")).toBeTruthy()
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it("goes back to the first page and clears the picked rows when the user picks another filter", async () => {
    serveWaitingAndFailed()
    Element.prototype.scrollIntoView = vi.fn()
    try {
      await tickTwoRowsOnPageTwo()

      fireEvent.mouseDown(screen.getByRole("tab", { name: /^Failed/ }), { button: 0 })

      await expectFirstFailedPageWithNoTicks()
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it("opens the first page of a picked filter that has fewer pages than the page that showed", async () => {
    serveWaitingAndFailed(20, 8)
    Element.prototype.scrollIntoView = vi.fn()
    try {
      renderTab(5)
      const pages = await screen.findByRole("navigation", { name: "Pages of the list" })
      for (const shown of ["6–10", "11–15", "16–20"]) {
        fireEvent.click(within(pages).getByRole("button", { name: "Next" }))
        await within(pages).findByText(`${shown} of 28`)
      }

      fireEvent.mouseDown(screen.getByRole("tab", { name: /^Failed/ }), { button: 0 })

      await screen.findByText("Built.failed.E1.1080p-GRP")
      expect(within(screen.getByRole("navigation", { name: "Pages of the list" })).getByText("1–5 of 8")).toBeTruthy()
      expect(requests.filter(request => request.includes("filter=failed"))).toEqual(["GET /api/transfers?limit=5&offset=0&filter=failed"])
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it("starts no Shift range from a row that was ticked before a switch to another filter and back", async () => {
    serveWaitingAndFailed()
    renderTab(5)
    await tick("Built.all.E1.1080p-GRP")
    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Failed/ }), { button: 0 })
    await screen.findByText("Built.failed.E1.1080p-GRP")
    fireEvent.mouseDown(screen.getByRole("tab", { name: /^All/ }), { button: 0 })
    await screen.findByText("Built.all.E1.1080p-GRP")

    await tick("Built.all.E3.1080p-GRP", true)

    expect(within(selectionBar()!).getByText("1 selected")).toBeTruthy()
  })

  it("goes back to the first page and clears the picked rows when another browser picks another filter", async () => {
    serveWaitingAndFailed()
    Element.prototype.scrollIntoView = vi.fn()
    try {
      await tickTwoRowsOnPageTwo()

      act(() => { applyServerSettings({ "qui-list-filter:transfers": JSON.stringify("failed") }) })

      await expectFirstFailedPageWithNoTicks()
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it("closes the question of a bulk step and sends nothing when another browser picks another filter", async () => {
    serveWaitingAndFailed()
    answerBulk({ done: 7, skipped: 0, failed: 0, reasons: [] })
    renderTab(5)
    await rowOf("Built.all.E1.1080p-GRP")
    fireEvent.click(screen.getByRole("checkbox", { name: "Select the rows of this page" }))
    fireEvent.click(within(selectionBar()!).getByRole("button", { name: "Select all 19" }))
    fireEvent.click(within(selectionBar()!).getByRole("button", { name: "Remove" }))
    await screen.findByRole("alertdialog")

    act(() => { applyServerSettings({ "qui-list-filter:transfers": JSON.stringify("failed") }) })

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    await screen.findByText("Built.failed.E1.1080p-GRP")
    expect(selectionBar()).toBeNull()
    expect(requests.filter(request => request.startsWith("POST"))).toEqual([])
  })

  it("opens on the filter that the user picked last", async () => {
    renderTab()
    fireEvent.mouseDown(await screen.findByRole("tab", { name: /^Failed/ }), { button: 0 })
    await waitFor(() => expect(screen.queryByText("Show.S01.1080p-GRP")).toBeNull())
    cleanup()
    requests = []

    renderTab()
    await screen.findByText("Film.2019.2160p-ABC")
    expect(screen.getByRole("tab", { selected: true }).textContent).toMatch(/^Failed/)
    expect(requests).toEqual(["GET /api/transfers?filter=failed"])
  })

  it("shows no pages when the rows fit on one page", async () => {
    renderTab()
    await rowOf("Film.2019.2160p-ABC")
    expect(screen.queryByRole("navigation", { name: "Pages of the list" })).toBeNull()
  })

  it("puts the actions of a row in one menu on a phone", async () => {
    screenSize.phone = true
    renderTab()
    const tr = await rowOf("Film.2019.2160p-ABC")
    const menu = within(tr).getByRole("button", { name: "More actions" })
    expect(menu.getAttribute("aria-describedby")).toBe(within(tr).getByText("Film.2019.2160p-ABC").parentElement?.id)
    expect(within(tr).getAllByRole("button")).toEqual([menu])

    fireEvent.pointerDown(menu, { button: 0, ctrlKey: false })
    const items = (await screen.findAllByRole("menuitem")).map(item => item.textContent)
    expect(items).toEqual(["Details", "Retry", "Remove"])
    fireEvent.click(screen.getByRole("menuitem", { name: "Retry" }))
    await waitFor(() => expect(requests).toContain("POST /api/transfers/2/retry"))
  })

  it("sends one Retry for each row while the answers wait", async () => {
    let answer: () => void = () => {}
    const answered = new Promise<void>(resolve => { answer = resolve })
    server.use(http.post("*/api/transfers/:id/retry", async ({ params }) => {
      requests.push(`POST /api/transfers/${params.id}/retry`)
      await answered
      return HttpResponse.json({ id: 10 }, { status: 202 })
    }))
    renderTab()
    const first = within(await rowOf("Film.2019.2160p-ABC")).getByRole<HTMLButtonElement>("button", { name: "Retry" })
    const second = within(await rowOf("Doc.2018.720p-QRS")).getByRole<HTMLButtonElement>("button", { name: "Retry" })
    fireEvent.click(first)
    await waitFor(() => expect(first.disabled).toBe(true))
    fireEvent.click(second)
    await waitFor(() => expect(second.disabled).toBe(true))
    fireEvent.click(first)
    answer()

    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(2))
    expect(requests.filter(r => r.endsWith("/retry"))).toEqual(["POST /api/transfers/2/retry", "POST /api/transfers/4/retry"])
  })

  it("takes a removed row off the list before the answer, sends one Cancel while its answer waits, and keeps the Cancel question open until its answer", async () => {
    let answer: () => void = () => {}
    const answered = new Promise<void>(resolve => { answer = resolve })
    server.use(
      http.post("*/api/transfers/:id/cancel", async ({ params }) => {
        requests.push(`POST /api/transfers/${params.id}/cancel`)
        await answered
        return new HttpResponse(null, { status: 202, headers: { "Content-Length": "0" } })
      }),
      http.delete("*/api/transfers/:id", async ({ params }) => {
        requests.push(`DELETE /api/transfers/${params.id}`)
        await answered
        return new HttpResponse(null, { status: 204 })
      })
    )
    renderTab()
    const remove = within(await rowOf("Film.2019.2160p-ABC")).getByRole<HTMLButtonElement>("button", { name: "Remove" })
    fireEvent.click(remove)
    await waitFor(() => expect(screen.queryByText("Film.2019.2160p-ABC")).toBeNull())
    expect(screen.getByRole("tab", { name: /^Failed/ }).textContent).toBe("Failed 1")

    const cancel = within(await rowOf("Show.S01.1080p-GRP")).getByRole<HTMLButtonElement>("button", { name: "Cancel" })
    fireEvent.click(cancel)
    const dialog = await screen.findByRole("alertdialog")
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel the Transfer" }))
    await waitFor(() => expect(requests).toContain("POST /api/transfers/1/cancel"))
    expect(screen.getByRole("alertdialog")).toBe(dialog)
    expect(cancel.disabled).toBe(true)
    expect((await rowOf("Show.S01.1080p-GRP")).textContent).toContain("Cancelling…")
    answer()

    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(requests.filter(r => r.startsWith("DELETE") || r.endsWith("/cancel"))).toEqual(["DELETE /api/transfers/2", "POST /api/transfers/1/cancel"])
  })

  it("brings a removed row back and says why when qui refuses the remove", async () => {
    let refuse: () => void = () => {}
    const refused = new Promise<void>(resolve => { refuse = resolve })
    server.use(http.delete("*/api/transfers/:id", async () => {
      await refused
      return HttpResponse.json({ error: "The row is in use." }, { status: 409 })
    }))
    renderTab()
    fireEvent.click(within(await rowOf("Film.2019.2160p-ABC")).getByRole("button", { name: "Remove" }))
    await waitFor(() => expect(screen.queryByText("Film.2019.2160p-ABC")).toBeNull())

    refuse()
    expect(await rowOf("Film.2019.2160p-ABC")).toBeTruthy()
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
  })

  it("shows a cancelled row as Cancelling, without Cancel, until it ends", async () => {
    server.use(http.post("*/api/transfers/:id/cancel", () => new HttpResponse(null, { status: 202, headers: { "Content-Length": "0" } })))
    renderTab()
    fireEvent.click(within(await rowOf("Show.S01.1080p-GRP")).getByRole("button", { name: "Cancel" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel the Transfer" }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))

    const tr = await rowOf("Show.S01.1080p-GRP")
    expect(tr.textContent).toContain("Cancelling…")
    expect(tr.textContent).not.toContain("Copying")
    expect(buttonNames(tr)).toEqual(["Details"])
  })

  it("keeps Cancel on a row whose bulk Cancel qui refused or skipped", async () => {
    answerBulk({ done: 0, skipped: 1, failed: 0, reasons: [] })
    renderTab()
    await tick("Show.S01.1080p-GRP")
    fireEvent.click(within(selectionBar()!).getByRole("button", { name: "Cancel" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel the rows" }))
    await waitFor(() => expect(toast.info).toHaveBeenCalled())
    await waitFor(() => expect(selectionBar()).toBeNull())

    const tr = await rowOf("Show.S01.1080p-GRP")
    expect(tr.textContent).not.toContain("Cancelling…")
    expect(buttonNames(tr)).toContain("Cancel")
  })

  it("cancels a Transfer only after the user confirms", async () => {
    renderTab()
    fireEvent.click(within(await rowOf("Show.S01.1080p-GRP")).getByRole("button", { name: "Cancel" }))
    const dialog = await screen.findByRole("alertdialog")
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep running" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(requests.filter(r => r.includes("cancel"))).toEqual([])

    fireEvent.click(within(await rowOf("Show.S01.1080p-GRP")).getByRole("button", { name: "Cancel" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel the Transfer" }))
    await waitFor(() => expect(requests).toContain("POST /api/transfers/1/cancel"))
  })

  it("cancels and removes the picked rows that each step fits, after a question", async () => {
    answerBulk({ done: 1, skipped: 0, failed: 0, reasons: [] })
    renderTab()
    await tick("Show.S01.1080p-GRP")
    await tick("Film.2019.2160p-ABC")
    const bar = selectionBar()!
    expect(within(bar).getByText("2 selected")).toBeTruthy()
    expect(within(bar).getAllByRole("button").map(button => button.textContent)).toEqual(["Retry", "Cancel", "Remove", "Clear selection"])
    expect((await rowOf("Show.S01.1080p-GRP")).getAttribute("data-state")).toBe("selected")

    fireEvent.click(within(bar).getByRole("button", { name: "Cancel" }))
    const ask = await screen.findByRole("alertdialog")
    expect(within(ask).getByText(/^2 rows are selected\. qui cancels each one that has not ended/)).toBeTruthy()
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel the rows" }))
    await waitFor(() => expect(requests).toContain("POST /api/transfers/bulk {\"action\":\"cancel\",\"ids\":[1]}"))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("qui cancels 1 row.", { description: "1 row stays as it was: the action does not apply to it." }))
    await waitFor(() => expect(selectionBar()).toBeNull())

    await tick("Album.2020.FLAC-XYZ")
    expect(within(selectionBar()!).getAllByRole("button").map(button => button.textContent)).toEqual(["Remove", "Clear selection"])
    fireEvent.click(within(selectionBar()!).getByRole("button", { name: "Remove" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Keep the rows" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(requests.filter(r => r.includes("remove"))).toEqual([])

    fireEvent.click(within(selectionBar()!).getByRole("button", { name: "Remove" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove the rows" }))
    await waitFor(() => expect(requests).toContain("POST /api/transfers/bulk {\"action\":\"remove\",\"ids\":[3]}"))
  })

  it("retries the picked rows without a question, and ticks a range of rows with Shift", async () => {
    answerBulk({ done: 2, skipped: 0, failed: 0, reasons: [] })
    renderTab()
    await tick("Film.2019.2160p-ABC")
    await tick("Doc.2018.720p-QRS", true)
    expect(within(selectionBar()!).getByText("3 selected")).toBeTruthy()
    expect((await rowOf("Album.2020.FLAC-XYZ")).getAttribute("data-state")).toBe("selected")

    fireEvent.click(within(selectionBar()!).getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(requests).toContain("POST /api/transfers/bulk {\"action\":\"retry\",\"ids\":[2,4]}"))
    expect(screen.queryByRole("alertdialog")).toBeNull()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("2 rows run again.", { description: "1 row stays as it was: the action does not apply to it." }))

    await tick("Film.2019.2160p-ABC")
    fireEvent.click(within(selectionBar()!).getByRole("button", { name: "Clear selection" }))
    expect(selectionBar()).toBeNull()
  })

  it("picks a row on a click anywhere in it, and a range with Shift, but not on a click of its buttons", async () => {
    renderTab()
    fireEvent.click(await screen.findByText("Film.2019.2160p-ABC"))
    expect(within(selectionBar()!).getByText("1 selected")).toBeTruthy()
    fireEvent.click(await screen.findByText("Doc.2018.720p-QRS"), { shiftKey: true })
    expect(within(selectionBar()!).getByText("3 selected")).toBeTruthy()

    await openDetails("Album.2020.FLAC-XYZ")
    expect(within(selectionBar()!).getByText("3 selected")).toBeTruthy()
  })

  it("holds the steps of each row that a bulk step names until the bulk step answers", async () => {
    let answer: () => void = () => {}
    const answered = new Promise<void>(resolve => { answer = resolve })
    server.use(http.post("*/api/transfers/bulk", async ({ request }) => {
      requests.push(`POST /api/transfers/bulk ${JSON.stringify(await request.json())}`)
      await answered
      return HttpResponse.json({ done: 1, skipped: 0, failed: 0, reasons: [] })
    }))
    renderTab()
    const retry = within(await rowOf("Film.2019.2160p-ABC")).getByRole<HTMLButtonElement>("button", { name: "Retry" })
    const other = within(await rowOf("Doc.2018.720p-QRS")).getByRole<HTMLButtonElement>("button", { name: "Retry" })
    await tick("Film.2019.2160p-ABC")
    fireEvent.click(within(selectionBar()!).getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(requests).toContain("POST /api/transfers/bulk {\"action\":\"retry\",\"ids\":[2]}"))
    expect(retry.disabled).toBe(true)
    expect(other.disabled).toBe(false)
    fireEvent.click(retry)
    answer()

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("1 row runs again.", undefined))
    await waitFor(() => expect(retry.disabled).toBe(false))
    expect(requests.filter(r => r.endsWith("/retry"))).toEqual([])
  })

  it("leaves a row whose own Retry waits for its answer out of a bulk Retry", async () => {
    let answer: () => void = () => {}
    const answered = new Promise<void>(resolve => { answer = resolve })
    server.use(http.post("*/api/transfers/:id/retry", async ({ params }) => {
      requests.push(`POST /api/transfers/${params.id}/retry`)
      await answered
      return HttpResponse.json({ id: 10 }, { status: 202 })
    }))
    answerBulk({ done: 1, skipped: 0, failed: 0, reasons: [] })
    renderTab()
    const retry = within(await rowOf("Film.2019.2160p-ABC")).getByRole<HTMLButtonElement>("button", { name: "Retry" })
    fireEvent.click(retry)
    await waitFor(() => expect(retry.disabled).toBe(true))
    await tick("Film.2019.2160p-ABC")
    await tick("Doc.2018.720p-QRS")

    fireEvent.click(within(selectionBar()!).getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(requests.filter(r => r.startsWith("POST /api/transfers/bulk"))).toHaveLength(1))
    expect(requests.filter(r => r.startsWith("POST"))).toEqual([
      "POST /api/transfers/2/retry",
      "POST /api/transfers/bulk {\"action\":\"retry\",\"ids\":[4]}",
    ])
    answer()

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("1 row runs again.", { description: "1 row stays as it was: the action does not apply to it." }))
  })

  it("picks every row behind the chip, on every page, and sends the chip in place of the ids", async () => {
    const long = { active: 0, waiting: 12, finished: 0, failed: 0 }
    server.use(http.get("*/api/transfers", ({ request }) => {
      const offset = Number(new URL(request.url).searchParams.get("offset"))
      const rows = Array.from({ length: Math.min(5, long.waiting - offset) }, (_, i) =>
        row({ id: 1000 - offset - i, hash: `h${offset + i}`, name: `Built.Show.E${offset + i + 1}.1080p-GRP` }))
      return HttpResponse.json({ rows, counts: long })
    }))
    answerBulk({ done: 10, skipped: 1, failed: 1, reasons: [] })
    Element.prototype.scrollIntoView = vi.fn()
    try {
      renderTab(5)
      await tick("Built.Show.E2.1080p-GRP")
      fireEvent.click(within(screen.getByRole("navigation", { name: "Pages of the list" })).getByRole("button", { name: "Next" }))
      await screen.findByText("Built.Show.E6.1080p-GRP")
      expect(selectionBar()).toBeNull()

      const pageBox = screen.getByRole("checkbox", { name: "Select the rows of this page" })
      fireEvent.click(pageBox)
      expect(within(selectionBar()!).getByText("5 selected")).toBeTruthy()
      fireEvent.click(within(selectionBar()!).getByRole("button", { name: "Select all 12" }))
      expect(within(selectionBar()!).getByText("All 12 selected")).toBeTruthy()
      expect(pageBox.getAttribute("data-state")).toBe("checked")

      await tick("Built.Show.E7.1080p-GRP")
      expect(within(selectionBar()!).getByText("4 selected")).toBeTruthy()
      expect(pageBox.getAttribute("data-state")).toBe("indeterminate")
      fireEvent.click(pageBox)
      fireEvent.click(within(selectionBar()!).getByRole("button", { name: "Select all 12" }))

      expect(within(selectionBar()!).getAllByRole("button").map(button => button.textContent)).toEqual(["Cancel", "Remove", "Clear selection"])
      fireEvent.click(within(selectionBar()!).getByRole("button", { name: "Cancel" }))
      const ask = await screen.findByRole("alertdialog")
      expect(within(ask).getByText(/^12 rows are selected\./)).toBeTruthy()
      fireEvent.click(within(ask).getByRole("button", { name: "Cancel the rows" }))
      await waitFor(() => expect(requests).toContain("POST /api/transfers/bulk {\"action\":\"cancel\",\"filter\":\"all\"}"))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith("qui cancels 10 rows.", {
        description: "1 row stays as it was: the action does not apply to it. 1 row failed. The log of qui gives the reason.",
      }))
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it("says so when the action applies to no picked row", async () => {
    answerBulk({ done: 0, skipped: 3, failed: 0, reasons: [] })
    renderTab()
    await tick("Film.2019.2160p-ABC")
    fireEvent.click(within(selectionBar()!).getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith("The action does not apply to any selected row."))
  })

  it("names the reason of each row that qui refused", async () => {
    answerBulk({ done: 1, skipped: 0, failed: 1, reasons: ["The target has no free space for this Transfer."] })
    renderTab()
    await tick("Film.2019.2160p-ABC")
    await tick("Doc.2018.720p-QRS")
    fireEvent.click(within(selectionBar()!).getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("1 row runs again.", {
      description: "1 row failed. The target has no free space for this Transfer.",
    }))
  })

  it("takes no tick and no step on the rows of the last chip while the rows of the next chip load", async () => {
    let answer: () => void = () => {}
    const loaded = new Promise<void>(resolve => { answer = resolve })
    server.use(http.get("*/api/transfers", async ({ request }) => {
      const filter = new URL(request.url).searchParams.get("filter")
      if (filter === "failed") await loaded
      return HttpResponse.json(listOf(filter))
    }))
    renderTab()
    const copyingRow = await rowOf("Show.S01.1080p-GRP")
    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Failed/ }), { button: 0 })

    await waitFor(() => expect(within(copyingRow).getByRole<HTMLButtonElement>("checkbox").disabled).toBe(true))
    expect(screen.getByRole<HTMLButtonElement>("checkbox", { name: "Select the rows of this page" }).disabled).toBe(true)
    expect(within(copyingRow).getByRole<HTMLButtonElement>("button", { name: "Cancel" }).disabled).toBe(true)

    answer()
    await waitFor(() => expect(screen.queryByText("Show.S01.1080p-GRP")).toBeNull())
    expect(within(await rowOf("Film.2019.2160p-ABC")).getByRole<HTMLButtonElement>("checkbox").disabled).toBe(false)
  })

  it("keeps the start of a Shift range on its row when a refresh moves the rows", async () => {
    let newest = false
    server.use(http.get("*/api/transfers", () => {
      const list = listOf(null)
      return HttpResponse.json(newest ? { ...list, rows: [row({ id: 9, hash: "eeee", name: "New.2021.1080p-NEW" }), ...list.rows] } : list)
    }))
    renderTab()
    await tick("Film.2019.2160p-ABC")
    newest = true
    fireEvent.click(within(await rowOf("Doc.2018.720p-QRS")).getByRole("button", { name: "Retry" }))
    await rowOf("New.2021.1080p-NEW")

    await tick("Doc.2018.720p-QRS", true)
    expect(within(selectionBar()!).getByText("3 selected")).toBeTruthy()
    expect((await rowOf("Show.S01.1080p-GRP")).getAttribute("data-state")).toBeNull()
  })

  it("opens the Details dialog on Overview, with a short title, the name, the state, and the route", async () => {
    renderTab()
    const dialog = await openDetails("Film.2019.2160p-ABC")
    expect(within(dialog).getByRole("heading").textContent).toBe("Transfer details")
    expect(dialog.textContent).toContain("Film.2019.2160p-ABC")
    expect(dialog.textContent).toContain("seedbox → homelab")
    expect(selectedTab(dialog)).toBe("Overview")
    const overview = within(dialog).getByRole("tabpanel").textContent ?? ""
    expect(overview).toContain("Why it failed")
    expect(overview).toContain("A file on the target does not match.")
    expect(overview).toContain("By rule Move old seeds")
  })

  it("shows the torrents, the steps, and the log each in its own tab", async () => {
    renderTab()
    const dialog = await openDetails("Film.2019.2160p-ABC")
    openTab(dialog, /^Torrents/)
    const torrents = within(dialog).getByRole("tabpanel").textContent ?? ""
    expect(torrents).toContain("homelab")
    expect(torrents).toContain("/srv/movies")
    openTab(dialog, /^Log/)
    expect(within(dialog).getByRole("tabpanel").textContent).toContain("Passing 70 B by a Transfer torrent from seedbox to homelab.")
    openTab(dialog, /^Steps/)
    expect(within(dialog).getByRole("tabpanel").textContent).toContain("Passing by a Transfer torrent")
  })

  it("keeps the step that records the file names out of the Details dialog", async () => {
    renderTab()
    const dialog = await openDetails("Film.2019.2160p-ABC")
    openTab(dialog, /^Steps/)
    expect(stepLabels(dialog)).toEqual(["Started", "Passing by a Transfer torrent", "Another step", "Failed"])
  })

  it("names the torrent of a step that adds one, shows an add that ended once, and shows no other step data", async () => {
    server.use(http.get("*/api/transfers/:id", () => HttpResponse.json({
      ...detail,
      steps: [
        ...detail.steps.slice(0, 3),
        { name: "place", at: "2026-11-17T10:00:06Z", detail: "[]" },
        { name: "add", at: "2026-11-17T10:00:06Z", detail: "bbbb" },
        { name: "added", at: "2026-11-17T10:00:07Z", detail: "bbbb" },
      ],
    })))
    renderTab()
    const dialog = await openDetails("Film.2019.2160p-ABC")
    openTab(dialog, /^Steps/)
    expect(stepLabels(dialog)).toEqual(["Started", "Passing by a Transfer torrent", "Placed the files", "Added to the target"])
    const steps = within(dialog).getByRole("tabpanel")
    const added = within(steps).getAllByRole("listitem").at(-1)!
    expect(added.textContent).toContain("Added to the target")
    expect(added.textContent).toContain("Film.2019.2160p-ABC")
    expect(steps.textContent).not.toContain("[]")
    expect(steps.textContent).not.toContain("bbbb")
    expect(steps.textContent).not.toContain("Film.2019.2160p-ABC.mkv")
  })

  it("names the size, and the day of the steps and the log lines when they span more than one day", async () => {
    server.use(http.get("*/api/transfers/:id", () => HttpResponse.json({
      ...detail,
      size: 4 * 1024 ** 3,
      steps: [{ name: "start", at: "2026-11-15T10:00:00Z", detail: "" }, { name: "failed", at: "2026-11-17T10:00:07Z", detail: "" }],
      log: [
        { at: "2026-11-15T10:00:05Z", message: "First line." },
        { at: "2026-11-15T10:00:06Z", message: "Second line." },
        { at: "2026-11-17T10:00:05Z", message: "Last line." },
      ],
    })))
    renderTab()
    const dialog = await openDetails("Film.2019.2160p-ABC")
    expect(within(dialog).getByRole("tabpanel").textContent).toContain("Size4 GiB")
    openTab(dialog, /^Steps/)
    const clocks = Array.from(within(dialog).getByRole("tabpanel").querySelectorAll("time"), time => time.textContent)
    expect(clocks).toEqual([expect.stringMatching(/^2026-11-15 · \d\d:\d\d:00$/), expect.stringMatching(/^2026-11-17 · \d\d:\d\d:07$/)])
    openTab(dialog, /^Log/)
    const lines = within(within(dialog).getByRole("tabpanel")).getAllByRole("listitem").map(item => item.textContent)
    expect(lines).toEqual(["2026-11-15", expect.stringMatching(/First line\.$/), expect.stringMatching(/Second line\.$/), "2026-11-17", expect.stringMatching(/Last line\.$/)])
  })

  it("says that the details can be out of date when a refresh fails", async () => {
    renderTab()
    const dialog = await openDetails("Film.2019.2160p-ABC")
    expect(within(dialog).queryByRole("status")).toBeNull()
    server.use(http.get("*/api/transfers/:id", () => HttpResponse.json({ error: "qui does not answer." }, { status: 503 })))
    try {
      act(() => {
        focusManager.setFocused(false)
        focusManager.setFocused(true)
      })
      expect((await within(dialog).findByRole("status")).textContent).toBe("qui cannot refresh the details, so they can be out of date: qui does not answer.")
      expect(within(dialog).getByRole("tabpanel").textContent).toContain("A file on the target does not match.")
    } finally {
      focusManager.setFocused(undefined)
    }
  })

  it("puts the tabs beside the content on a wide screen, and above it on a phone", async () => {
    renderTab()
    let dialog = await openDetails("Film.2019.2160p-ABC")
    expect(within(dialog).getByRole("tablist").getAttribute("aria-orientation")).toBe("vertical")
    fireEvent.keyDown(dialog, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    cleanup()

    screenSize.phone = true
    renderTab()
    dialog = await openDetails("Film.2019.2160p-ABC")
    expect(within(dialog).getByRole("tablist").getAttribute("aria-orientation")).toBe("horizontal")
  })

  it("opens again on Overview after the user looked at another tab", async () => {
    renderTab()
    let dialog = await openDetails("Film.2019.2160p-ABC")
    openTab(dialog, /^Log/)
    expect(selectedTab(dialog)).toMatch(/^Log/)
    fireEvent.keyDown(dialog, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    dialog = await openDetails("Film.2019.2160p-ABC")
    expect(selectedTab(dialog)).toBe("Overview")
  })

  it("shows made-up names in incognito mode, and hides the failure reason", async () => {
    incognito.on = true
    renderTab()
    await screen.findAllByText(fakeName("aaaa"))
    const table = screen.getByRole("table").textContent ?? ""
    for (const name of ["Show.S01.1080p-GRP", "Film.2019.2160p-ABC", "Album.2020.FLAC-XYZ", "Doc.2018.720p-QRS"]) {
      expect(table).not.toContain(name)
    }
    expect(table).not.toContain("A file on the target does not match.")
    expect(table).not.toContain("homelab does not answer.")
    expect(table).toContain("Hidden in incognito mode")
  })

  it("shows made-up names and save paths in the Details dialog in incognito mode, and hides the log and the step data", async () => {
    incognito.on = true
    server.use(http.get("*/api/transfers/:id", () => HttpResponse.json({
      ...detail,
      steps: [...detail.steps, { name: "place", at: "2026-11-17T10:00:06Z", detail: "[\"Film.2019.2160p-ABC/film.mkv\"]" }, { name: "added", at: "2026-11-17T10:00:07Z", detail: "bbbb" }],
      members: [{ ...detail.members[0], category: "movies-private", tags: ["tracker-tag"] }],
    })))
    renderTab()
    await screen.findAllByText(fakeName("aaaa"))
    const tr = document.querySelector<HTMLElement>("[data-transfer-id='2']")!
    fireEvent.click(within(tr).getByRole("button", { name: "Details" }))
    const dialog = await screen.findByRole("dialog")
    await within(dialog).findByText(fakeName("aaaa"))
    let text = within(dialog).getByRole("tabpanel").textContent ?? ""
    expect(text).toContain("Hidden in incognito mode")
    const real = ["Film.2019.2160p-ABC", "/srv/movies", "A file on the target does not match.", "Passing 70 B", "movies-private", "tracker-tag"]
    const expectNoRealValue = () => {
      const all = dialog.textContent ?? ""
      for (const value of real) expect(all, value).not.toContain(value)
    }
    expectNoRealValue()
    openTab(dialog, /^Torrents/)
    text = within(dialog).getByRole("tabpanel").textContent ?? ""
    expect(text).toContain(fakeName("bbbb"))
    expect(text).toContain(renderHook(() => useIncognito()).result.current.savePath("/srv/movies"))
    expectNoRealValue()
    openTab(dialog, /^Steps/)
    text = within(dialog).getByRole("tabpanel").textContent ?? ""
    expect(text).toContain("Placed the files")
    expect(text).toContain(fakeName("bbbb"))
    expectNoRealValue()
    openTab(dialog, /^Log/)
    expect(within(dialog).getByRole("tabpanel").textContent).toContain("Hidden in incognito mode")
    expectNoRealValue()
  })
})
