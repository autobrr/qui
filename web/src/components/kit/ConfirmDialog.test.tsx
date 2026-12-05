/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import "@/i18n"

import { stubPhone } from "@/test/stubPhone"

import { ConfirmDialog } from "./ConfirmDialog"

afterEach(cleanup)

describe("ConfirmDialog", () => {
  it("stays open when the step fails, so the user can try again", async () => {
    const onOpenChange = vi.fn()
    let fail: (error: Error) => void = () => {}
    const onConfirm = () => new Promise<void>((_resolve, reject) => {
      fail = reject
    })
    render(<ConfirmDialog open onOpenChange={onOpenChange} title="Delete seedbox?" description="It goes away." confirmLabel="Delete" onConfirm={onConfirm} />)

    const confirm = screen.getByRole("button", { name: "Delete" }) as HTMLButtonElement
    fireEvent.click(confirm)
    await waitFor(() => expect(confirm.disabled).toBe(true))
    fail(new Error("server down"))

    await waitFor(() => expect(confirm.disabled).toBe(false))
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })

  it("names the button that closes the dialog with cancelLabel, so that a Cancel step does not get two Cancel buttons", () => {
    const onOpenChange = vi.fn()
    const onConfirm = vi.fn()
    render(<ConfirmDialog open onOpenChange={onOpenChange} title="Cancel this run?" description="It stops." confirmLabel="Cancel the run" cancelLabel="Keep running" onConfirm={onConfirm} />)

    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Keep running" }))

    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it.each([
    ["upright", true],
    ["tablet", false],
    ["desktop", false],
  ] as const)("on a %s screen, asks as an alert in a drawer: %s, with Cancel focused", async (screenKind, drawer) => {
    stubPhone(screenKind)
    render(<ConfirmDialog open onOpenChange={() => {}} title="Delete seedbox?" description="It goes away." confirmLabel="Delete" onConfirm={() => {}} />)

    const alert = screen.getByRole("alertdialog")
    expect(alert.hasAttribute("data-vaul-drawer")).toBe(drawer)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })))
  })

  it.each(["upright", "desktop"] as const)("on a %s screen, stays open on Escape while the step runs", async (screenKind) => {
    stubPhone(screenKind)
    const onOpenChange = vi.fn()
    render(<ConfirmDialog open onOpenChange={onOpenChange} title="Delete seedbox?" description="It goes away." confirmLabel="Delete" onConfirm={() => new Promise(() => {})} />)

    const confirm = screen.getByRole("button", { name: "Delete" }) as HTMLButtonElement
    fireEvent.click(confirm)
    await waitFor(() => expect(confirm.disabled).toBe(true))
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" })

    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it("closes at once with closeAtOnce while the step still runs", () => {
    const onOpenChange = vi.fn()
    render(<ConfirmDialog open onOpenChange={onOpenChange} closeAtOnce title="Delete key?" description="It stops working." confirmLabel="Delete" onConfirm={() => new Promise(() => {})} />)

    fireEvent.click(screen.getByRole("button", { name: "Delete" }))

    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("puts a list in its description outside a paragraph", () => {
    render(<ConfirmDialog open onOpenChange={() => {}} title="Restore?" description={<ul><li>Two torrents</li></ul>} confirmLabel="Restore" onConfirm={() => {}} />)

    expect(screen.getByRole("listitem").closest("p")).toBeNull()
  })
})
