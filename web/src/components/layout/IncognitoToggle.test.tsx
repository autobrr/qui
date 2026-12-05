/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it } from "vitest"

import "@/i18n"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { TooltipProvider } from "@/components/ui/tooltip"
import { _resetClientSettingsForTests, markClientSettingsUnavailable } from "@/lib/client-settings"

import { IncognitoMenuItem, IncognitoToggle } from "./IncognitoToggle"

function renderBoth() {
  render(
    <TooltipProvider>
      <IncognitoToggle keepOnPhone />
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>more</DropdownMenuTrigger>
        <DropdownMenuContent>
          <IncognitoMenuItem />
        </DropdownMenuContent>
      </DropdownMenu>
    </TooltipProvider>
  )
}

const menuSwitch = () => screen.getByRole("menuitemcheckbox", { name: "Incognito" })
const headerToggle = (name: string) => screen.getByRole("button", { name, hidden: true })

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  markClientSettingsUnavailable()
})

describe("IncognitoMenuItem", () => {
  it("turns incognito on and off with the header toggle, and the menu stays open", () => {
    renderBoth()
    expect(menuSwitch().getAttribute("aria-checked")).toBe("false")

    act(() => fireEvent.click(menuSwitch()))
    expect(screen.queryByRole("menu")).not.toBeNull()
    expect(menuSwitch().getAttribute("aria-checked")).toBe("true")
    expect(headerToggle("Turn off incognito mode").getAttribute("aria-pressed")).toBe("true")

    act(() => fireEvent.click(headerToggle("Turn off incognito mode")))
    expect(menuSwitch().getAttribute("aria-checked")).toBe("false")
  })

  it("takes a change only after the first read of the server ends", () => {
    _resetClientSettingsForTests()
    renderBoth()

    act(() => fireEvent.click(menuSwitch()))
    expect(menuSwitch().getAttribute("aria-checked")).toBe("false")

    act(() => markClientSettingsUnavailable())
    act(() => fireEvent.click(menuSwitch()))
    expect(menuSwitch().getAttribute("aria-checked")).toBe("true")
  })
})
