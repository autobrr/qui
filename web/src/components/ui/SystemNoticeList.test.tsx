/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { SystemNoticeList } from "@/components/ui/SystemNoticeList"
import { TooltipProvider } from "@/components/ui/tooltip"
import { DatabaseShrinkContext } from "@/hooks/useDatabaseShrink"
import { systemNoticesQueryKey } from "@/hooks/useSystemNotices"
import "@/i18n"
import { server } from "@/test/msw/server"
import type { SystemNotice } from "@/types"

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, search, children, ...props }: { to: string; search?: Record<string, string>; children: ReactNode }) => (
    <a href={`${to}?${new URLSearchParams(search)}`} {...props}>{children}</a>
  ),
}))

vi.mock("@/lib/system-notice", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/system-notice")>()
  return {
    ...original,
    systemNoticeRoutes: { ...original.systemNoticeRoutes, key_rejected: { to: "/settings", search: { tab: "indexers" } } },
  }
})

const shrink = vi.hoisted(() => ({ requestShrink: vi.fn(async () => {}), pending: false }))

const problemReports = vi.hoisted(() => ({ available: false }))
vi.mock("@/hooks/useProblemReportsAvailable", () => ({ useProblemReportsAvailable: () => problemReports.available }))

const minute = 60 * 1000

function notice(kind: string, cause: string, openedMinutesAgo: number): SystemNotice {
  return { kind, severity: "error", dismissible: false, cause, openedAt: new Date(Date.now() - openedMinutesAgo * minute).toISOString() }
}

const recordingStopped = notice("recording_stopped", "write the transfer history of instance 1: attempt to write a readonly database", 4)
const unknownKind = notice("brand_new_kind", "something new broke", 6 * 60)
const keyRejected = notice("key_rejected", "401 Unauthorized", 2 * 24 * 60)

function renderList(notices: SystemNotice[]) {
  server.use(http.get("*/api/system-notices", () => HttpResponse.json(notices)))
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <DatabaseShrinkContext.Provider value={shrink}>
        <TooltipProvider>
          <SystemNoticeList />
        </TooltipProvider>
      </DatabaseShrinkContext.Provider>
    </QueryClientProvider>
  )
  return queryClient
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  problemReports.available = false
})

describe("SystemNoticeList", () => {
  it("shows one row for each open notice under a count", async () => {
    renderList([recordingStopped, unknownKind])

    const list = await screen.findByRole("region", { name: /Needs attention/ })
    const rows = within(list).getAllByRole("button")
    expect(rows.map((row) => row.textContent)).toEqual(["Recording stopped4m", "System notice6h"])
    expect(list.textContent).toContain("Needs attention2")
  })

  it("opens the detail of a notice with its effect, fix, and cause", async () => {
    renderList([recordingStopped])

    fireEvent.click(await screen.findByRole("button", { name: /Recording stopped/ }))

    const detail = await screen.findByRole("dialog", { name: "Recording stopped" })
    expect(detail.textContent).toContain("qui cannot write the transfer history. It tries again at the next write.")
    expect(detail.textContent).toContain("Make sure that the disk has free space and that qui can write its database file.")
    expect(detail.textContent).toContain("attempt to write a readonly database")
    expect(within(detail).getByRole("button", { name: "Copy Cause" })).toBeDefined()
    expect(within(detail).queryByRole("link")).toBeNull()
  })

  it("counts a notice that opened under a minute ago as one minute old", async () => {
    renderList([notice("recording_stopped", "database or disk is full", 0)])

    const row = await screen.findByRole("button", { name: /Recording stopped/ })
    expect(row.textContent).toBe("Recording stopped1m")
    fireEvent.click(row)
    expect((await screen.findByRole("dialog")).textContent).toContain("1 minute ago")
  })

  it("links a notice with a fix page to that page", async () => {
    renderList([keyRejected])

    fireEvent.click(await screen.findByRole("button", { name: /System notice/ }))

    const link = within(await screen.findByRole("dialog")).getByRole("link")
    expect(link.getAttribute("href")).toBe("/settings?tab=indexers")
  })

  it("shows the generic texts and the cause for a kind it does not know", async () => {
    renderList([unknownKind])

    fireEvent.click(await screen.findByRole("button", { name: /System notice/ }))

    const detail = await screen.findByRole("dialog")
    expect(detail.textContent).toContain("qui found a fault that needs an action from you.")
    expect(detail.textContent).toContain("The qui log has the details.")
    expect(detail.textContent).toContain("something new broke")
  })

  it("shows no label when no notice is open", async () => {
    const queryClient = renderList([])

    await waitFor(() => expect(queryClient.getQueryState(systemNoticesQueryKey)?.status).toBe("success"))
    expect(screen.queryByText("Needs attention")).toBeNull()
  })

  it.each([
    { kind: "brand_new_kind", dismissible: true },
    { kind: "low_disk", dismissible: false },
  ])("shows Dismiss on a $kind notice only when it says dismissible is $dismissible", async ({ kind, dismissible }) => {
    renderList([{ ...notice(kind, "cause", 3), dismissible }])

    fireEvent.click(await screen.findByRole("button", { name: /System notice|Low disk/ }))

    const detail = await screen.findByRole("dialog")
    expect(within(detail).queryAllByRole("button", { name: "Dismiss" })).toHaveLength(dismissible ? 1 : 0)
  })

  it("gives Shrink failed the fix of its reason, Try again, and Dismiss", async () => {
    const dismissed: string[] = []
    server.use(http.delete("*/api/system-notices/:kind", ({ params }) => {
      dismissed.push(String(params.kind))
      return new HttpResponse(null, { status: 204 })
    }))
    renderList([{ ...notice("shrink_failed", "database or disk is full (13)", 3), severity: "warning", dismissible: true, reason: "disk_full" }])

    fireEvent.click(await screen.findByRole("button", { name: /Shrink failed/ }))

    const detail = await screen.findByRole("dialog", { name: "Shrink failed" })
    expect(detail.textContent).toContain("Free space on the disk, then try again.")
    expect(within(detail).queryByRole("link")).toBeNull()
    fireEvent.click(within(detail).getByRole("button", { name: "Try again" }))
    expect(shrink.requestShrink).toHaveBeenCalledTimes(1)
    fireEvent.click(within(detail).getByRole("button", { name: "Dismiss" }))
    await waitFor(() => expect(dismissed).toEqual(["shrink_failed"]))
  })

  it("puts Try again, Dismiss, and Report this of Shrink failed in one row, in that order", async () => {
    problemReports.available = true
    renderList([{ ...notice("shrink_failed", "database or disk is full (13)", 3), severity: "warning", dismissible: true, reason: "disk_full" }])

    fireEvent.click(await screen.findByRole("button", { name: /Shrink failed/ }))

    const detail = await screen.findByRole("dialog", { name: "Shrink failed" })
    const names = ["Try again", "Dismiss", "Report this"]
    const rows = new Set(names.map((name) => within(detail).getByRole("button", { name }).parentElement))
    expect(rows.size).toBe(1)
    const [row] = rows
    expect(Array.from(row?.children ?? [], (child) => child.textContent)).toEqual(names)
  })

  it("gives Low disk its fix, a link to the Statistics settings, and a dismiss that hides it", async () => {
    let open: SystemNotice[] = [{
      ...notice("low_disk", "400 MB free of 10 GB on the disk of the database file. The limit is 500 MB.", 3),
      severity: "warning",
      dismissible: true,
    }]
    const dismissed: string[] = []
    server.use(http.delete("*/api/system-notices/:kind", ({ params }) => {
      dismissed.push(String(params.kind))
      open = []
      return new HttpResponse(null, { status: 204 })
    }))
    server.use(http.get("*/api/system-notices", () => HttpResponse.json(open)))
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <DatabaseShrinkContext.Provider value={shrink}>
          <TooltipProvider>
            <SystemNoticeList />
          </TooltipProvider>
        </DatabaseShrinkContext.Provider>
      </QueryClientProvider>
    )

    fireEvent.click(await screen.findByRole("button", { name: /Low disk/ }))

    const detail = await screen.findByRole("dialog", { name: "Low disk" })
    expect(detail.textContent).toContain("When the disk is full, each write of qui fails.")
    expect(detail.textContent).toContain("Free space on the disk, lower \"Keep daily detail for\", or delete older history in the Statistics settings.")
    expect(detail.textContent).toContain("400 MB free of 10 GB")
    expect(within(detail).getByRole("link", { name: "Open the Statistics settings" }).getAttribute("href")).toBe("/settings?tab=statistics")
    fireEvent.click(within(detail).getByRole("button", { name: "Dismiss" }))

    await waitFor(() => expect(dismissed).toEqual(["low_disk"]))
    await waitFor(() => expect(screen.queryByRole("button", { name: /Low disk/ })).toBeNull())
  })

  it("gives Database copy failed its texts and a Dismiss button, with no Try again", async () => {
    const dismissed: string[] = []
    server.use(http.delete("*/api/system-notices/:kind", ({ params }) => {
      dismissed.push(String(params.kind))
      return new HttpResponse(null, { status: 204 })
    }))
    renderList([{ ...notice("pre_migration_copy_failed", "rename the temporary copy: file exists", 3), severity: "warning", dismissible: true }])

    fireEvent.click(await screen.findByRole("button", { name: /Database copy failed/ }))

    const detail = await screen.findByRole("dialog", { name: "Database copy failed" })
    expect(detail.textContent).toContain("qui could not save a copy of the database for this update, so there is no way back to the previous version.")
    expect(detail.textContent).toContain("Make sure that the data folder has free space and that qui can write to it")
    expect(detail.textContent).toContain("rename the temporary copy: file exists")
    expect(within(detail).queryByRole("button", { name: "Try again" })).toBeNull()
    expect(within(detail).queryByRole("link")).toBeNull()
    fireEvent.click(within(detail).getByRole("button", { name: "Dismiss" }))
    await waitFor(() => expect(dismissed).toEqual(["pre_migration_copy_failed"]))
  })

  it("links an unknown shrink failure to the log", async () => {
    renderList([{ ...notice("shrink_failed", "disk I/O error", 3), severity: "warning", dismissible: true, reason: "unknown" }])

    fireEvent.click(await screen.findByRole("button", { name: /Shrink failed/ }))

    const detail = await screen.findByRole("dialog", { name: "Shrink failed" })
    expect(detail.textContent).toContain("The qui log has the details.")
    expect(within(detail).getByRole("link", { name: "Open the log" }).getAttribute("href")).toBe("/settings?tab=logs")
  })
})
