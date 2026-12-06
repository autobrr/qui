/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useState } from "react"
import { afterEach, expect, it } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"

import { SidebarHeaderButton } from "./Sidebar"

afterEach(cleanup)

function Presses({ disabled }: { disabled: boolean }) {
  const [presses, setPresses] = useState(0)
  return (
    <TooltipProvider>
      <SidebarHeaderButton label={`Pressed ${presses} times`} tooltipSide="bottom" disabled={disabled} onClick={() => setPresses(presses + 1)}>
        <span />
      </SidebarHeaderButton>
    </TooltipProvider>
  )
}

it.each([
  { name: "takes a press", disabled: false, label: "Pressed 1 times" },
  { name: "stays a live button and ignores a press while the saved settings load", disabled: true, label: "Pressed 0 times" },
])("a button at the top of the sidebar $name", ({ disabled, label }) => {
  render(<Presses disabled={disabled} />)

  expect(screen.getByRole("button").hasAttribute("disabled")).toBe(false)
  fireEvent.click(screen.getByRole("button"))
  expect(screen.getByRole("button").getAttribute("aria-label")).toBe(label)
})
