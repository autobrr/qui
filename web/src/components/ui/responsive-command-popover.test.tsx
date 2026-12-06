/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import "@/i18n"

import { stubPhone } from "@/test/stubPhone"

import { ResponsiveCommand, ResponsiveCommandInput, ResponsiveCommandItem, ResponsiveCommandList, ResponsiveCommandPopover } from "./responsive-command-popover"

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, "scrollIntoView")
})

function renderPicker() {
  return render(
    <ResponsiveCommandPopover open onOpenChange={() => {}} title="Category" trigger={<button type="button">Pick</button>}>
      <ResponsiveCommand>
        <ResponsiveCommandInput aria-label="Search categories" />
        <ResponsiveCommandList>
          <ResponsiveCommandItem value="movies">Movies</ResponsiveCommandItem>
        </ResponsiveCommandList>
      </ResponsiveCommand>
    </ResponsiveCommandPopover>
  )
}

describe("ResponsiveCommandPopover", () => {
  it.each([
    ["upright", true],
    ["sideways", true],
    ["tablet", false],
    ["desktop", false],
  ] as const)("on a %s screen, opens in a drawer: %s", (screenKind, drawer) => {
    stubPhone(screenKind)
    renderPicker()

    expect(document.querySelector("[data-vaul-drawer]") !== null).toBe(drawer)
    expect(screen.getByRole("option", { name: "Movies" })).toBeTruthy()
  })

  it.each([
    ["upright", false],
    ["tablet", false],
    ["desktop", true],
  ] as const)("on a %s screen, puts the focus in its search field on open: %s", async (screenKind, searchFocused) => {
    stubPhone(screenKind)
    renderPicker()
    const search = document.querySelector("[cmdk-input]")

    await waitFor(() => expect(document.activeElement).not.toBe(document.body))
    expect(document.activeElement === search).toBe(searchFocused)
  })

  it("lifts its drawer above the keyboard", () => {
    stubPhone("upright")
    vi.stubGlobal("innerHeight", 844)
    vi.stubGlobal("visualViewport", Object.assign(new EventTarget(), { offsetTop: 0, height: 500, width: 390 }))
    renderPicker()

    expect(screen.getByRole("dialog").style.bottom).toBe("344px")
  })
})
