/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import "@/i18n"

import { stubPhone } from "@/test/stubPhone"

import { BottomSheet, ResponsiveDialog } from "./ResponsiveDialog"

describe("BottomSheet", () => {
  it.each([
    [false, true, true],
    [false, false, false],
    [true, true, true],
    [true, false, false],
  ])("closes on Escape only while it is dismissible (closeButton %s, dismissible %s)", (closeButton, dismissible, closes) => {
    const onOpenChange = vi.fn()
    render(
      <BottomSheet open onOpenChange={onOpenChange} closeButton={closeButton} dismissible={dismissible} title="Delete">
        <span>Rows</span>
      </BottomSheet>
    )

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })

    expect(onOpenChange.mock.calls.some(([open]) => open === false)).toBe(closes)
  })

  it("shows a close button only with closeButton", () => {
    const { rerender } = render(<BottomSheet open onOpenChange={() => {}} title="Report"><span>Rows</span></BottomSheet>)
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull()

    rerender(<BottomSheet open onOpenChange={() => {}} closeButton title="Report"><span>Rows</span></BottomSheet>)
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy()
  })

  it("puts headerStart before the title", () => {
    render(
      <BottomSheet open onOpenChange={() => {}} title="Limits" headerStart={<button type="button">Back</button>}>
        <span>Rows</span>
      </BottomSheet>
    )

    const back = screen.getByRole("button", { name: "Back" })
    const title = screen.getByRole("heading", { name: "Limits" })
    expect(back.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe("ResponsiveDialog", () => {
  it.each([
    ["upright", false],
    ["desktop", true],
  ] as const)("on a %s screen, shows a close button: %s", (kind, closeButton) => {
    stubPhone(kind)
    render(
      <ResponsiveDialog open onOpenChange={() => {}} title="Edit">
        <span>Fields</span>
      </ResponsiveDialog>
    )

    expect(screen.queryByRole("button", { name: "Close" }) !== null).toBe(closeButton)
  })
})
