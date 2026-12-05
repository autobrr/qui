/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { Progress } from "./progress"

describe("Progress", () => {
  it("shows a bar with no known total as indeterminate and busy, with no fill of a share", () => {
    render(<Progress indeterminate value={30} aria-label="Backup" />)
    const bar = screen.getByRole("progressbar", { name: "Backup" })

    expect(bar.dataset.state).toBe("indeterminate")
    expect(bar.getAttribute("aria-busy")).toBe("true")
    expect(bar.hasAttribute("aria-valuenow")).toBe(false)
    expect(bar.querySelector<HTMLElement>("[data-slot=progress-indicator]")?.style.transform).toBe("")
  })

  it("fills the share of a known total", () => {
    render(<Progress value={30} aria-label="Backup" />)
    const bar = screen.getByRole("progressbar", { name: "Backup" })

    expect(bar.getAttribute("aria-valuenow")).toBe("30")
    expect(bar.querySelector<HTMLElement>("[data-slot=progress-indicator]")?.style.transform).toBe("translateX(-70%)")
  })
})
