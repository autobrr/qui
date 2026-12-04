/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { EmptyTile } from "./EmptyTile"

describe("EmptyTile", () => {
  it("shows its own action beside the add tile, and each runs its own step", () => {
    const onAdd = vi.fn()
    const onSelect = vi.fn()
    render(<EmptyTile title="No indexer matches the filters" onAdd={onAdd} action={{ label: "Clear filters", onSelect }} />)

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }))
    expect(onSelect).toHaveBeenCalledOnce()
    expect(onAdd).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "No indexer matches the filters" }))
    expect(onAdd).toHaveBeenCalledOnce()
  })

  it("shows the action on a tile with nothing to add", () => {
    const onSelect = vi.fn()
    render(<EmptyTile title="No run matches" action={{ label: "Clear filters", onSelect }} />)

    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Clear filters"])
  })
})
