/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import "@/i18n"

import { stubPhone } from "@/test/stubPhone"

import { ConfirmDialog } from "./ConfirmDialog"

afterEach(cleanup)

describe("ConfirmDialog", () => {
  it("stays open when the step fails, so the user can try again, with a list in its description", async () => {
    const onOpenChange = vi.fn()
    let fail: (error: Error) => void = () => {}
    const onConfirm = () => new Promise<void>((_resolve, reject) => {
      fail = reject
    })
    render(<ConfirmDialog open onOpenChange={onOpenChange} title="Delete seedbox?" description={<ul><li>Two torrents</li></ul>} confirmLabel="Delete" onConfirm={onConfirm} />)
    expect(screen.getByRole("listitem").closest("p")).toBeNull()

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

  it("shows the secondary step beside Cancel, and runs it without the confirm", () => {
    const onConfirm = vi.fn()
    const undo = vi.fn()
    render(<ConfirmDialog open onOpenChange={() => {}} title="Delete later?" description="It goes later." confirmLabel="Update schedule" onConfirm={onConfirm} secondary={<button type="button" onClick={undo}>Cancel scheduled delete</button>} />)

    const alert = screen.getByRole("alertdialog")
    fireEvent.click(within(alert).getByRole("button", { name: "Cancel scheduled delete" }))

    expect(undo).toHaveBeenCalledOnce()
    expect(onConfirm).not.toHaveBeenCalled()
    expect(within(alert).getByRole("button", { name: "Cancel" })).not.toBeNull()
  })

  it("closes at once with closeAtOnce while the step still runs", () => {
    const onOpenChange = vi.fn()
    render(<ConfirmDialog open onOpenChange={onOpenChange} closeAtOnce title="Delete key?" description="It stops working." confirmLabel="Delete" onConfirm={() => new Promise(() => {})} />)

    fireEvent.click(screen.getByRole("button", { name: "Delete" }))

    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("hands close focus to a caller-supplied onCloseAutoFocus and falls back to the opener when not prevented", async () => {
    const view = render(
      <>
        <button type="button">Opener</button>
        <button type="button">Next target</button>
        <ConfirmDialog open={false} onOpenChange={() => {}} title="Remove?" description="Gone." confirmLabel="Remove" onConfirm={() => {}} />
      </>
    )

    const opener = screen.getByRole("button", { name: "Opener" })
    const nextTarget = screen.getByRole("button", { name: "Next target" })
    opener.focus()

    const handoffFocus = (event: Event) => {
      event.preventDefault()
      nextTarget.focus()
    }
    view.rerender(
      <>
        <button type="button">Opener</button>
        <button type="button">Next target</button>
        <ConfirmDialog open onOpenChange={() => {}} onCloseAutoFocus={handoffFocus} title="Remove?" description="Gone." confirmLabel="Remove" onConfirm={() => {}} />
      </>
    )
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })))

    view.rerender(
      <>
        <button type="button">Opener</button>
        <button type="button">Next target</button>
        <ConfirmDialog open={false} onOpenChange={() => {}} onCloseAutoFocus={handoffFocus} title="Remove?" description="Gone." confirmLabel="Remove" onConfirm={() => {}} />
      </>
    )
    await waitFor(() => expect(document.activeElement).toBe(nextTarget))

    opener.focus()
    const observeOnly = () => {}
    view.rerender(
      <>
        <button type="button">Opener</button>
        <button type="button">Next target</button>
        <ConfirmDialog open onOpenChange={() => {}} onCloseAutoFocus={observeOnly} title="Remove?" description="Gone." confirmLabel="Remove" onConfirm={() => {}} />
      </>
    )
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })))

    view.rerender(
      <>
        <button type="button">Opener</button>
        <button type="button">Next target</button>
        <ConfirmDialog open={false} onOpenChange={() => {}} onCloseAutoFocus={observeOnly} title="Remove?" description="Gone." confirmLabel="Remove" onConfirm={() => {}} />
      </>
    )
    await waitFor(() => expect(document.activeElement).toBe(opener))
  })
})
