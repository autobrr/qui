/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { ColumnFilterPopover } from "./ColumnFilterPopover"

function renderInScroller() {
  render(
    <TooltipProvider>
      <div data-testid="scroller" style={{ overflowX: "auto", overflowY: "auto" }}>
        <ColumnFilterPopover columnId="name" columnName="Name" columnType="string" onApply={vi.fn()} />
      </div>
    </TooltipProvider>
  )
  return screen.getByTestId("scroller")
}

function scroll(scroller: HTMLElement, position: { left?: number; top?: number }) {
  if (position.left !== undefined) scroller.scrollLeft = position.left
  if (position.top !== undefined) scroller.scrollTop = position.top
  fireEvent.scroll(scroller)
}

describe("ColumnFilterPopover", () => {
  afterEach(cleanup)

  it("closes when the table scrolls sideways, and stays open on a vertical scroll", () => {
    const scroller = renderInScroller()
    const trigger = screen.getByRole("button")

    fireEvent.click(trigger)
    expect(screen.queryByRole("dialog")).not.toBeNull()

    scroll(scroller, { top: 40 })
    expect(screen.queryByRole("dialog")).not.toBeNull()

    scroll(scroller, { left: 40 })
    expect(screen.queryByRole("dialog")).toBeNull()

    fireEvent.click(trigger)
    expect(screen.queryByRole("dialog")).not.toBeNull()

    scroll(scroller, { top: 80 })
    expect(screen.queryByRole("dialog")).not.toBeNull()

    scroll(scroller, { left: 80 })
    expect(screen.queryByRole("dialog")).toBeNull()
  })
})
