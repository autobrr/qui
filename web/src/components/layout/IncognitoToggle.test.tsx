/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { beforeEach, describe, expect, it } from "vitest"

import "@/i18n"
import { TooltipProvider } from "@/components/ui/tooltip"
import { _resetClientSettingsForTests, applyServerSettings, markClientSettingsUnavailable } from "@/lib/client-settings"

import { IncognitoModePicker, IncognitoToggle } from "./IncognitoToggle"

function renderBoth() {
  render(
    <TooltipProvider>
      <IncognitoToggle keepOnPhone />
      <IncognitoModePicker />
    </TooltipProvider>
  )
}

const incognitoGroup = () => screen.getByRole("group", { name: "Incognito" })
const offButton = () => within(incognitoGroup()).getByRole("button", { name: "Off" })
const onButton = () => within(incognitoGroup()).getByRole("button", { name: "On" })
const headerToggle = (name: string) => screen.getByRole("button", { name })

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  markClientSettingsUnavailable()
})

describe("IncognitoModePicker", () => {
  it("turns incognito on and off with the header toggle", () => {
    renderBoth()
    expect(offButton().getAttribute("aria-pressed")).toBe("true")
    expect(onButton().getAttribute("aria-pressed")).toBe("false")

    act(() => fireEvent.click(onButton()))
    expect(onButton().getAttribute("aria-pressed")).toBe("true")
    expect(offButton().getAttribute("aria-pressed")).toBe("false")
    expect(headerToggle("Turn off incognito mode").getAttribute("aria-pressed")).toBe("true")

    act(() => fireEvent.click(headerToggle("Turn off incognito mode")))
    expect(offButton().getAttribute("aria-pressed")).toBe("true")
    expect(onButton().getAttribute("aria-pressed")).toBe("false")
  })

  it("takes a change only after the first read of the server ends", () => {
    _resetClientSettingsForTests()
    renderBoth()

    expect(onButton().hasAttribute("disabled")).toBe(true)
    expect(offButton().hasAttribute("disabled")).toBe(true)
    act(() => fireEvent.click(onButton()))
    expect(onButton().getAttribute("aria-pressed")).toBe("false")

    act(() => markClientSettingsUnavailable())
    expect(onButton().hasAttribute("disabled")).toBe(false)
    act(() => fireEvent.click(onButton()))
    expect(onButton().getAttribute("aria-pressed")).toBe("true")
  })

  it("shows the header toggle as a live button before the first read of the server ends, and takes a press only after it", () => {
    _resetClientSettingsForTests()
    renderBoth()

    expect(headerToggle("Turn on incognito mode").hasAttribute("disabled")).toBe(false)
    act(() => fireEvent.click(headerToggle("Turn on incognito mode")))
    expect(onButton().getAttribute("aria-pressed")).toBe("false")

    act(() => markClientSettingsUnavailable())
    act(() => fireEvent.click(headerToggle("Turn on incognito mode")))
    expect(onButton().getAttribute("aria-pressed")).toBe("true")
  })

  it("writes nothing when tapping the active option before a server value arrives", () => {
    renderBoth()

    act(() => fireEvent.click(offButton()))
    expect(localStorage.getItem("qui-incognito-mode")).toBeNull()

    act(() => {
      applyServerSettings({ "qui-incognito-mode": "true" })
    })
    expect(onButton().getAttribute("aria-pressed")).toBe("true")
  })
})
