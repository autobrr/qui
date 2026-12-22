/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useRef, useState, type AnchorHTMLAttributes, type ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { _resetClientSettingsForTests, markClientSettingsUnavailable } from "@/lib/client-settings"
import { stubPhone } from "@/test/stubPhone"

import { DisplayProfileSheet } from "./DisplayProfileSheet"

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, search, children, ...props }: { to: string; search?: Record<string, string>; children?: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={`${to}${search ? `?${new URLSearchParams(search)}` : ""}`} {...props} onClick={(event) => { event.preventDefault(); props.onClick?.(event) }}>{children}</a>
  ),
}))

function Harness() {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  return (
    <TooltipProvider>
      <button ref={triggerRef} type="button" onClick={() => setOpen(true)}>Sort</button>
      <DisplayProfileSheet open={open} onOpenChange={setOpen} returnFocusRef={triggerRef} />
    </TooltipProvider>
  )
}

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  markClientSettingsUnavailable()
})

describe("DisplayProfileSheet", () => {
  it.each([
    ["upright", "drawer"],
    ["tablet", "dialog"],
  ] as const)("on a %s screen, opens Display Profiles as a %s with a close button", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(<Harness />)

    fireEvent.click(screen.getByRole("button", { name: "Sort" }))

    const panel = await screen.findByRole("dialog", { name: "Display profile" })
    expect(panel.hasAttribute("data-vaul-drawer")).toBe(expected === "drawer")
    if (expected === "dialog") expect(panel.getAttribute("data-slot")).toBe("dialog-content")
    expect(screen.getByRole("button", { name: "Close" })).not.toBeNull()
  })

  it.each([
    ["upright", "sheet-content"],
    ["tablet", "dialog-content"],
  ] as const)("on a %s screen, hands off Display Profiles to New Display Profile with one panel at a time, keyboard down, and restores focus on close", async (screenKind, expectedSlot) => {
    stubPhone(screenKind)
    render(<Harness />)

    const trigger = screen.getByRole("button", { name: "Sort" })
    trigger.focus()
    fireEvent.click(trigger)
    await screen.findByRole("dialog", { name: "Display profile" })

    fireEvent.click(screen.getByRole("button", { name: "New profile from this setup…" }))
    expect(screen.queryByRole("dialog", { name: "New profile" })).toBeNull()

    const formPanel = await screen.findByRole("dialog", { name: "New profile" })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    expect(formPanel.getAttribute("data-slot")).toBe(expectedSlot)
    expect(document.activeElement).not.toBe(screen.getByLabelText("Name"))
    expect(formPanel.contains(document.activeElement)).toBe(true)

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })
})
