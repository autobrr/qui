/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, screen } from "@testing-library/react"
import { Trash2 } from "lucide-react"
import { describe, expect, it, vi } from "vitest"

import { Button } from "./button"

describe("Button", () => {
  it("shows a spinner in place of its icon and takes no click while pending", () => {
    const onClick = vi.fn()
    render(<Button pending onClick={onClick}><Trash2 data-testid="icon" />Delete</Button>)

    const button = screen.getByRole("button", { name: "Delete" })
    fireEvent.click(button)

    expect(onClick).not.toHaveBeenCalled()
    expect(button.getAttribute("aria-busy")).toBe("true")
    expect(button.querySelector("[data-slot=button-spinner]")).not.toBeNull()
    expect(button.className).toContain("[&>svg:not([data-slot=button-spinner])]:hidden")
  })

  it("holds the icon and the spinner for the same wait, so a fast answer swaps nothing", () => {
    render(<Button pending><Trash2 />Delete</Button>)

    const button = screen.getByRole("button", { name: "Delete" })

    expect(button.querySelector("[data-slot=button-spinner]")?.getAttribute("class")).toContain("animate-pending-spinner")
    expect(button.className).toContain("[&>svg:not([data-slot=button-spinner])]:animate-pending-icon")
  })

  it("renders no spinner and stays enabled when not pending", () => {
    const onClick = vi.fn()
    render(<Button onClick={onClick}>Save</Button>)

    const button = screen.getByRole("button", { name: "Save" })
    fireEvent.click(button)

    expect(onClick).toHaveBeenCalledOnce()
    expect(button.hasAttribute("aria-busy")).toBe(false)
    expect(button.querySelector("[data-slot=button-spinner]")).toBeNull()
  })
})
