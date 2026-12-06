/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import "@/i18n"

import { stubPhone } from "@/test/stubPhone"

import { ChecklistPicker } from "./ChecklistPicker"

function openPicker() {
  render(
    <ChecklistPicker
      trigger={<button type="button">Indexers</button>}
      title="Indexers"
      options={[{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }]}
      selected={new Set(["a"])}
      onChange={() => {}}
    />
  )
  fireEvent.click(screen.getByRole("button", { name: "Indexers" }))
}

describe("ChecklistPicker", () => {
  it.each([
    ["upright", true],
    ["sideways", true],
    ["tablet", false],
    ["desktop", false],
  ] as const)("on a %s screen, opens in a drawer: %s", async (screenKind, drawer) => {
    stubPhone(screenKind)
    openPicker()

    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Alpha" })).toBeTruthy())
    expect(document.querySelector("[data-vaul-drawer]") !== null).toBe(drawer)
  })
})
