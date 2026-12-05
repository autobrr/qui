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

  it("runs the click of the headerStart control and keeps the sheet open", () => {
    const onBack = vi.fn()
    const onOpenChange = vi.fn()
    render(
      <BottomSheet open onOpenChange={onOpenChange} title="Limits" headerStart={<button type="button" onClick={onBack}>Back</button>}>
        <span>Rows</span>
      </BottomSheet>
    )

    fireEvent.click(screen.getByRole("button", { name: "Back" }))

    expect(onBack).toHaveBeenCalledTimes(1)
    expect(onOpenChange).not.toHaveBeenCalled()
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

describe("fullHeight", () => {
  it.each([["phone", "h-[92dvh]"], ["desktop", "h-[85dvh]"]] as const)("keeps the %s panel at its full height, so a short list does not shrink it", (kind, height) => {
    stubPhone(kind === "phone" ? "upright" : "desktop")
    const { rerender } = render(<ResponsiveDialog open onOpenChange={() => {}} title="Run"><span>Rows</span></ResponsiveDialog>)
    expect(screen.getByRole("dialog").classList.contains(height)).toBe(false)

    rerender(<ResponsiveDialog open onOpenChange={() => {}} fullHeight title="Run"><span>Rows</span></ResponsiveDialog>)
    expect(screen.getByRole("dialog").classList.contains(height)).toBe(true)
    vi.unstubAllGlobals()
  })
})
