/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { DialogActions } from "@/components/kit/DialogActions"
import { Button } from "@/components/ui/button"
import { stubPhone } from "@/test/stubPhone"

describe("DialogActions", () => {
  it.each(["upright", "desktop"] as const)("on a %s screen, puts the secondary step before Cancel and the confirm, and keeps the note above them", (screenKind) => {
    stubPhone(screenKind)
    const reset = vi.fn()
    render(
      <DialogActions note={<p>Pick a value first</p>} secondary={<Button onClick={reset}>Reset</Button>}>
        <Button>Cancel</Button>
        <Button>Apply</Button>
      </DialogActions>
    )

    const order = [screen.getByText("Pick a value first"), ...screen.getAllByRole("button")].map(element => element.textContent)
    expect(order).toEqual(["Pick a value first", "Reset", "Cancel", "Apply"])
    fireEvent.click(screen.getByRole("button", { name: "Reset" }))
    expect(reset).toHaveBeenCalledTimes(1)
  })
})
