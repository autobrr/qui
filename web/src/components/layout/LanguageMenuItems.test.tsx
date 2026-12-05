/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import i18n, { changeLanguage, isLanguageLoading } from "@/i18n"
import { LanguageMenuItems } from "./LanguageMenuItems"

beforeEach(async () => {
  await changeLanguage("en")
})

function languageMenu() {
  return (
    <DropdownMenu open>
      <DropdownMenuTrigger>language</DropdownMenuTrigger>
      <DropdownMenuContent>
        <LanguageMenuItems />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

describe("LanguageMenuItems", () => {
  it.each([
    { menu: "the same menu", openedAgain: false },
    { menu: "a menu that was opened again", openedAgain: true },
  ])("keeps English when English is picked in $menu while another language still loads", async ({ openedAgain }) => {
    const first = render(languageMenu())

    fireEvent.click(screen.getByRole("menuitem", { name: "Deutsch" }))
    if (openedAgain) {
      first.unmount()
      render(languageMenu())
    }
    fireEvent.click(screen.getByRole("menuitem", { name: "English" }))

    expect(localStorage.getItem("qui.language")).toBe("en")
    await vi.waitFor(() => expect(document.querySelector("[aria-busy]")).toBeNull())
    await vi.waitFor(() => expect(isLanguageLoading()).toBe(false))
    expect(i18n.language).toBe("en")
  })
})
