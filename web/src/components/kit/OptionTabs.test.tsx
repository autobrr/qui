/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, screen } from "@testing-library/react"
import { useState } from "react"
import { describe, expect, it, onTestFinished, vi } from "vitest"

import { stubPhone } from "@/test/stubPhone"

import { OptionTabs } from "./OptionTabs"

type Client = "terminal" | "editor" | "other"

const OPTIONS: { value: Client; label: string }[] = [
  { value: "terminal", label: "Terminal" },
  { value: "editor", label: "Editor" },
  { value: "other", label: "Other" },
]

function Setup() {
  const [shown, setShown] = useState<Client>("terminal")
  return (
    <>
      <OptionTabs value={shown} onValueChange={setShown} label="Client" options={OPTIONS} />
      <p data-testid="shown">{shown}</p>
    </>
  )
}

const shown = () => screen.getByTestId("shown").textContent

describe("OptionTabs", () => {
  it("shows each option as a tab with no All tab, and gives the pick to its owner", () => {
    render(<Setup />)

    expect(screen.getByRole("tablist", { name: "Client" })).toBeTruthy()
    expect(screen.getAllByRole("tab").map(tab => tab.textContent)).toEqual(["Terminal", "Editor", "Other"])
    expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Terminal")

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Editor" }), { button: 0 })
    expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Editor")
    expect(shown()).toBe("editor")
  })

  it("shows the options as a dropdown when the tabs do not fit their row, and gives the pick to its owner", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(500)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300)
    Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: vi.fn() })
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView")
    })
    render(<Setup />)

    expect(screen.queryByRole("tab")).toBeNull()
    const dropdown = screen.getByRole("combobox", { name: "Client" })
    expect(dropdown.textContent).toBe("Terminal")

    fireEvent.keyDown(dropdown, { key: "ArrowDown" })
    expect((await screen.findAllByRole("option")).map(option => option.textContent)).toEqual(["Terminal", "Editor", "Other"])
    fireEvent.click(screen.getByRole("option", { name: "Other" }))
    expect(screen.getByRole("combobox", { name: "Client" }).textContent).toBe("Other")
    expect(shown()).toBe("other")
  })

  it("shows a dropdown on a phone when its owner asks for one, even when the tabs fit, and tabs on a desktop", () => {
    stubPhone("upright")
    const { unmount } = render(<OptionTabs value="terminal" onValueChange={() => {}} label="Client" options={OPTIONS} phoneDropdown />)
    expect(screen.queryByRole("tab")).toBeNull()
    expect(screen.getByRole("combobox", { name: "Client" }).textContent).toBe("Terminal")
    unmount()

    stubPhone("desktop")
    render(<OptionTabs value="terminal" onValueChange={() => {}} label="Client" options={OPTIONS} phoneDropdown />)
    expect(screen.getAllByRole("tab")).toHaveLength(3)
    expect(screen.queryByRole("combobox")).toBeNull()
  })
})
