/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import i18n, { changeLanguage } from "@/i18n"
import { LanguageMenuItems } from "./LanguageMenuItems"

beforeEach(async () => {
  await changeLanguage("en")
})

describe("LanguageMenuItems", () => {
  it("keeps English when English is picked while another language still loads", async () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>language</DropdownMenuTrigger>
        <DropdownMenuContent>
          <LanguageMenuItems />
        </DropdownMenuContent>
      </DropdownMenu>
    )

    fireEvent.click(screen.getByRole("menuitem", { name: "Deutsch" }))
    fireEvent.click(screen.getByRole("menuitem", { name: "English" }))

    await vi.waitFor(() => expect(document.querySelector("[aria-busy]")).toBeNull())
    expect(i18n.language).toBe("en")
    expect(localStorage.getItem("qui.language")).toBe("en")
  })
})
