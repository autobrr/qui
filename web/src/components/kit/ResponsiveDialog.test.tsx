/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import "@/i18n"

import { stubPhone } from "@/test/stubPhone"

import { BottomSheet, ResponsiveDialog } from "./ResponsiveDialog"

const PHONE_GUTTER = ["pl-[max(1rem,env(safe-area-inset-left))]", "pr-[max(1rem,env(safe-area-inset-right))]"]
const HOME_BAR = "pb-[max(1rem,env(safe-area-inset-bottom))]"

function part(text: string): HTMLElement {
  const node = screen.getByText(text)
  const owner = node.closest<HTMLElement>("[class*='pl-'], [class*='px-']")
  if (!owner) throw new Error(`no padded part holds ${text}`)
  return owner
}

describe("BottomSheet", () => {
  it.each([false, true])("gives the header, pinned row, body, and footer the same 16 px side padding, past the close button (closeButton %s)", (closeButton) => {
    render(
      <BottomSheet open onOpenChange={() => {}} closeButton={closeButton} title="Limits" pinned={<span>Filter</span>} footer={<span>Save</span>}>
        <span>Rows</span>
      </BottomSheet>
    )

    for (const text of ["Filter", "Rows", "Save"]) {
      expect(part(text).className.split(" ")).toEqual(expect.arrayContaining(PHONE_GUTTER))
    }
    expect(part("Limits").className.split(" ")).toEqual(expect.arrayContaining(closeButton ? [PHONE_GUTTER[0], "pr-12"] : PHONE_GUTTER))
  })

  it("keeps the footer clear of the home bar, and the body when there is no footer", () => {
    const { rerender } = render(
      <BottomSheet open onOpenChange={() => {}} title="Limits" footer={<span>Save</span>}>
        <span>Rows</span>
      </BottomSheet>
    )
    expect(part("Save").className).toContain(HOME_BAR)
    expect(part("Rows").className).not.toContain(HOME_BAR)

    rerender(
      <BottomSheet open onOpenChange={() => {}} title="Limits">
        <span>Rows</span>
      </BottomSheet>
    )
    expect(part("Rows").className).toContain(HOME_BAR)
  })

  it.each([false, true])("stays open on Escape while it is not dismissible (closeButton %s)", (closeButton) => {
    const onOpenChange = vi.fn()
    render(
      <BottomSheet open onOpenChange={onOpenChange} closeButton={closeButton} dismissible={false} title="Delete">
        <span>Rows</span>
      </BottomSheet>
    )

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })

    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })

  it("shows a close button only with closeButton", () => {
    const { rerender } = render(<BottomSheet open onOpenChange={() => {}} title="Report"><span>Rows</span></BottomSheet>)
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull()

    rerender(<BottomSheet open onOpenChange={() => {}} closeButton title="Report"><span>Rows</span></BottomSheet>)
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy()
  })
})

describe("ResponsiveDialog", () => {
  it.each([
    ["upright", PHONE_GUTTER],
    ["desktop", ["px-6"]],
  ] as const)("on a %s screen, pads every part the same", (kind, gutter) => {
    stubPhone(kind)
    render(
      <ResponsiveDialog open onOpenChange={() => {}} title="Edit" footer={<span>Save</span>}>
        <span>Fields</span>
      </ResponsiveDialog>
    )

    for (const text of ["Edit", "Fields", "Save"]) {
      expect(part(text).className.split(" ")).toEqual(expect.arrayContaining([...gutter]))
    }
  })
})
