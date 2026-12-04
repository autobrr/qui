/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { SwitchRow } from "./SwitchRow"

describe("SwitchRow", () => {
  it("keeps a pending switch at full strength and ignores a flip until its save ends", () => {
    const onCheckedChange = vi.fn()
    const { rerender } = render(<SwitchRow label="Read only" checked onCheckedChange={onCheckedChange} pending />)
    const toggle = screen.getByRole("switch", { name: "Read only" })

    expect(toggle.hasAttribute("disabled")).toBe(false)
    expect(toggle.getAttribute("aria-busy")).toBe("true")
    fireEvent.click(toggle)
    expect(onCheckedChange).not.toHaveBeenCalled()

    rerender(<SwitchRow label="Read only" checked onCheckedChange={onCheckedChange} />)
    fireEvent.click(toggle)
    expect(onCheckedChange).toHaveBeenCalledWith(false)
  })
})
