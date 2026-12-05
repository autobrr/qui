/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import "@/i18n"

import { SearchInput } from "./SearchInput"

describe("SearchInput", () => {
  it("names the button that clears the search", () => {
    const onClear = vi.fn()
    render(<SearchInput aria-label="Search torrents" value="ubuntu" onChange={() => {}} onClear={onClear} />)

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }))
    expect(onClear).toHaveBeenCalledOnce()
  })
})
