/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { closeProblemReport, readProblemReportOpenState } from "@/components/problem-reports/open"
import { Toaster } from "@/components/ui/sonner"
import { closeRecentToasts, forgetToasts, openRecentToasts } from "@/lib/toast-center"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const incognito = vi.hoisted(() => ({ on: false }))
const reports = vi.hoisted(() => ({ available: false }))
vi.mock("@/lib/incognito", () => ({ useIncognitoMode: () => [incognito.on, () => {}] }))
vi.mock("@/hooks/useProblemReportsAvailable", () => ({ useProblemReportsAvailable: () => reports.available }))

const STEP_MS = 100

async function pass(ms: number) {
  for (let left = ms; left >= 0; left -= STEP_MS) {
    await act(() => vi.advanceTimersByTimeAsync(Math.min(STEP_MS, left)))
  }
}

async function show(send: () => unknown) {
  act(() => {
    send()
  })
  await pass(0)
}

describe("Toaster", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "requestAnimationFrame", "cancelAnimationFrame"] })
    incognito.on = false
    reports.available = false
  })

  afterEach(async () => {
    act(() => {
      closeProblemReport()
      closeRecentToasts()
      forgetToasts()
    })
    await pass(1000)
    vi.useRealTimers()
  })

  it.each([
    { kind: "result", send: () => toast.success("3 torrents paused"), life: 4000 },
    { kind: "failure", send: () => toast.error("3 torrents paused"), life: 6000 },
  ])("shows a $kind for $life ms", async ({ send, life }) => {
    render(<Toaster />)
    await show(send)

    await pass(life - 100)
    expect(screen.getByText("3 torrents paused")).toBeTruthy()

    await pass(1000)
    expect(screen.queryByText("3 torrents paused")).toBeNull()
  })

  it("holds a toast while the pointer is on it, and for 0.9 s after", async () => {
    render(<Toaster />)
    await show(() => toast.success("3 torrents paused"))
    const region = screen.getByRole("region", { name: "Messages" })

    await pass(3000)
    fireEvent.pointerEnter(region)
    await pass(8000)
    expect(screen.getByText("3 torrents paused")).toBeTruthy()

    fireEvent.pointerLeave(region)
    await pass(1800)
    expect(screen.getByText("3 torrents paused")).toBeTruthy()

    await pass(400)
    expect(screen.queryByText("3 torrents paused")).toBeNull()
  })

  it("collects a failure that timed out in a badge, and the badge opens the recent messages", async () => {
    render(<Toaster />)
    await show(() => toast.error("Delete failed", { description: "qBittorrent answered 409" }))
    await show(() => toast.success("Tags saved"))
    expect(screen.queryByRole("button", { name: "1 failed" })).toBeNull()

    await pass(7000)
    fireEvent.click(screen.getByRole("button", { name: "1 failed" }))
    await pass(0)

    const recent = within(screen.getByRole("dialog", { name: "Recent messages" }))
    expect(recent.getByText("Delete failed")).toBeTruthy()
    expect(recent.getByText("qBittorrent answered 409")).toBeTruthy()
    expect(recent.getByText("Tags saved")).toBeTruthy()
    expect(recent.queryByRole("button", { name: "Report this" })).toBeNull()

    fireEvent.click(recent.getByRole("button", { name: "Close" }))
    await pass(1000)
    expect(screen.queryByRole("dialog", { name: "Recent messages" })).toBeNull()
    expect(screen.queryByRole("button", { name: "1 failed" })).toBeNull()
  })

  it("reports one failed action from Recent messages with the message and its details", async () => {
    reports.available = true
    render(<Toaster />)
    await show(() => toast.error("Save failed", { description: "Storage full" }))
    await show(() => toast.success("Tags saved"))
    act(() => openRecentToasts())
    await pass(0)

    fireEvent.click(screen.getByRole("button", { name: "Report this" }))
    await pass(1000)

    expect(screen.queryByRole("dialog", { name: "Recent messages" })).toBeNull()
    expect(readProblemReportOpenState()).toMatchObject({
      open: true, subject: { startedFrom: "menu", error: "Save failed\nStorage full" },
    })
  })

  it("leaves no badge for a failure that the user closed", async () => {
    render(<Toaster />)
    await show(() => toast.error("Delete failed"))

    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    await pass(7000)

    expect(screen.queryByText("Delete failed")).toBeNull()
    expect(screen.queryByRole("button", { name: "1 failed" })).toBeNull()
  })

  it("says Still working on a spinner after 10 s, and keeps it", async () => {
    render(<Toaster />)
    await show(() => toast.loading("Running workflow Cleanup"))

    await pass(9900)
    expect(screen.queryByText("Still working")).toBeNull()

    await pass(200)
    expect(screen.getByText("Still working")).toBeTruthy()

    await pass(20_000)
    expect(screen.getByText("Running workflow Cleanup")).toBeTruthy()
  })

  it("counts the 10 s of a spinner from its last news", async () => {
    render(<Toaster />)
    await show(() => toast.loading("Planned 1 of 3", { id: "plan" }))
    await pass(8000)
    await show(() => toast.loading("Planned 2 of 3", { id: "plan" }))

    await pass(9000)
    expect(screen.getByText("Planned 2 of 3")).toBeTruthy()
    expect(screen.queryByText("Still working")).toBeNull()

    await pass(1200)
    expect(screen.getByText("Still working")).toBeTruthy()

    await show(() => toast.loading("Planned 3 of 3", { id: "plan" }))
    expect(screen.queryByText("Still working")).toBeNull()
  })

  it("puts the result in the place of its spinner, and the result then leaves", async () => {
    render(<Toaster />)
    let id: string | number = ""
    await show(() => {
      id = toast.loading("Running workflow Cleanup")
    })
    await pass(12_000)

    await show(() => toast.success("Workflow Cleanup ran", { id }))
    expect(screen.queryByText("Still working")).toBeNull()
    expect(screen.getByText("Workflow Cleanup ran")).toBeTruthy()

    await pass(5000)
    expect(screen.queryByText("Workflow Cleanup ran")).toBeNull()
  })

  it("counts the toasts under the newest one", async () => {
    render(<Toaster />)
    for (const name of ["first", "second", "third"]) await show(() => toast.success(name))

    const front = () => screen.getAllByRole("status").find(notice => !notice.inert)!
    expect(within(front()).getByText("third")).toBeTruthy()
    expect(within(front()).getByRole("button", { name: "2 more messages" })).toBeTruthy()

    fireEvent.click(within(front()).getByRole("button", { name: "Close" }))
    await pass(500)
    expect(within(front()).getByText("second")).toBeTruthy()
    expect(within(front()).getByRole("button", { name: "1 more message" })).toBeTruthy()
  })

  it("empties the recent messages and the screen when Incognito mode turns on", async () => {
    const { rerender } = render(<Toaster />)
    await show(() => toast.success("Ledger.Lantern.S01E01 added"))
    await show(() => toast.error("Ledger.Lantern.S01E02 failed"))

    incognito.on = true
    rerender(<Toaster />)
    await pass(100)
    expect(screen.queryByText("Ledger.Lantern.S01E02 failed")).toBeNull()

    act(() => openRecentToasts())
    await pass(0)
    const recent = within(screen.getByRole("dialog", { name: "Recent messages" }))
    expect(recent.queryByText(/Ledger\.Lantern/)).toBeNull()
    expect(recent.queryAllByRole("listitem")).toHaveLength(0)
  })

  it("keeps no message that shows while Incognito mode is on, and offers no Details", async () => {
    incognito.on = true
    render(<Toaster />)
    await pass(0)
    await show(() => toast.success("Renamed to Ledger.Lantern.S01E03"))
    await show(() => toast.error("Move failed", { description: "qBittorrent answered 409" }))
    expect(screen.queryByRole("button", { name: "Details" })).toBeNull()

    await pass(7000)
    act(() => openRecentToasts())
    await pass(0)
    const recent = within(screen.getByRole("dialog", { name: "Recent messages" }))
    expect(recent.queryByText(/Ledger\.Lantern/)).toBeNull()
    expect(recent.queryAllByRole("listitem")).toHaveLength(0)
  })

  describe("while a form is open", () => {
    function Form({ onOpenChange = () => {} }: { onOpenChange?: (open: boolean) => void }) {
      return (
        <ResponsiveDialog kind="form" open onOpenChange={onOpenChange} title="Add torrent">
          Pick a file
        </ResponsiveDialog>
      )
    }

    it("leaves no badge when a failure times out", async () => {
      const { rerender } = render(<><Form /><Toaster /></>)
      await show(() => toast.error("Add failed", { description: "The file is not a torrent" }))
      expect(screen.getByText("Add failed")).toBeTruthy()
      expect(screen.queryByRole("button", { name: "Details" })).toBeNull()

      await pass(7000)
      expect(screen.queryByText("Add failed")).toBeNull()
      expect(screen.queryByRole("button", { name: "1 failed" })).toBeNull()

      rerender(<Toaster />)
      await pass(1000)
      expect(screen.queryByRole("button", { name: "1 failed" })).toBeNull()
    })

    it("hides the badge of an earlier failure until the form closes", async () => {
      const { rerender } = render(<Toaster />)
      await show(() => toast.error("Delete failed"))
      await pass(7000)
      expect(screen.getByRole("button", { name: "1 failed" })).toBeTruthy()

      rerender(<><Form /><Toaster /></>)
      await pass(0)
      expect(screen.queryByRole("button", { name: "1 failed", hidden: true })).toBeNull()

      rerender(<Toaster />)
      await pass(1000)
      expect(screen.getByRole("button", { name: "1 failed" })).toBeTruthy()
    })

    it("keeps the form open when the user closes a toast", async () => {
      const onOpenChange = vi.fn()
      render(<><Form onOpenChange={onOpenChange} /><Toaster /></>)
      await show(() => toast.error("Add failed"))
      const close = within(screen.getByRole("alert", { hidden: true })).getByRole("button", { name: "Close", hidden: true })

      fireEvent.pointerDown(close)
      fireEvent.click(close)
      await pass(1000)

      expect(screen.queryByText("Add failed")).toBeNull()
      expect(onOpenChange).not.toHaveBeenCalled()
    })
  })
})
