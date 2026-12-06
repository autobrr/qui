/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { http, HttpResponse } from "msw"
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { getThemeById, registerBuiltinThemes, registerCustomThemes } from "@/config/themes"
import { storedThemeId } from "@/lib/theme-storage"
import { server } from "@/test/msw/server"
import { stubPhone } from "@/test/stubPhone"
import { setTheme, setThemeMode } from "@/utils/theme"

vi.mock("@/utils/fontLoader", () => ({ loadThemeFonts: vi.fn() }))
vi.mock("@/hooks/useDebounce", () => ({ useDebounce: (value: unknown) => value }))
vi.mock("@/hooks/useMediaQuery", async (importOriginal) => ({ ...await importOriginal<typeof import("@/hooks/useMediaQuery")>(), useIsMobile: () => false }))
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

import { CustomThemeEditor } from "@/components/themes/CustomThemeEditor"

const DRAFT = "/* @name: Draft */\n:root { --background: ivory; }\n.dark { --background: navy; }\n"

function customStyle(): string | null {
  return document.getElementById("custom-theme-style")?.textContent ?? null
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
  registerBuiltinThemes([{
    id: "minimal",
    name: "Minimal",
    cssVars: { light: { "--background": "white" }, dark: { "--background": "black" } },
  }])
})

afterEach(() => {
  cleanup()
  registerCustomThemes([])
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe("CustomThemeEditor", () => {
  it.each([
    ["tablet", false],
    ["desktop", true],
  ] as const)("on a %s screen, puts the focus in the name field on open: %s", async (screenKind, nameFocused) => {
    stubPhone(screenKind)
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TooltipProvider>
          <CustomThemeEditor target={{ kind: "new" }} onClose={() => {}} />
        </TooltipProvider>
      </QueryClientProvider>
    )

    await waitFor(() => expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true))
    expect(document.activeElement === screen.getByLabelText("themes.custom.editor.name")).toBe(nameFocused)
  })

  it("keeps the draft on the page through a mode change, and ends it on close", async () => {
    await setTheme("minimal", "dark")
    const client = new QueryClient()
    const { unmount } = render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <CustomThemeEditor target={{ kind: "new" }} onClose={() => {}} />
        </TooltipProvider>
      </QueryClientProvider>
    )

    fireEvent.change(screen.getByLabelText("themes.custom.editor.css"), { target: { value: DRAFT } })
    expect(customStyle()).toBe(DRAFT)
    expect(document.documentElement.classList.contains("dark")).toBe(true)

    await act(async () => {
      await setThemeMode("light")
    })

    expect(customStyle()).toBe(DRAFT)
    expect(document.documentElement.classList.contains("dark")).toBe(false)

    unmount()
    await act(async () => {})
    expect(customStyle()).toBeNull()
    expect(document.documentElement.getAttribute("data-theme")).toBe("minimal")
  })

  it("keeps a theme picked while a saved new theme still loads", async () => {
    registerBuiltinThemes([
      { id: "minimal", name: "Minimal", cssVars: { light: { "--background": "white" }, dark: { "--background": "black" } } },
      { id: "plain", name: "Plain", cssVars: { light: { "--background": "gray" }, dark: { "--background": "gray" } } },
    ])
    await setTheme("minimal", "dark")
    const saved = { id: "draft", filename: "draft.css", css: DRAFT }
    let releaseList = () => {}
    const listHeld = new Promise<void>(resolve => { releaseList = resolve })
    server.use(
      http.post("*/api/themes/custom", () => HttpResponse.json(saved, { status: 201 })),
      http.get("*/api/themes/custom", async () => {
        await listHeld
        return HttpResponse.json({ directory: "/themes", themes: [saved] })
      })
    )
    function Host() {
      const [open, setOpen] = useState(true)
      return open ? <CustomThemeEditor target={{ kind: "new" }} onClose={() => setOpen(false)} /> : null
    }
    const client = new QueryClient()
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <Host />
        </TooltipProvider>
      </QueryClientProvider>
    )

    fireEvent.change(screen.getByLabelText("themes.custom.editor.css"), { target: { value: DRAFT } })
    fireEvent.click(screen.getByRole("button", { name: "themes.custom.editor.save" }))
    await waitFor(() => expect(screen.queryByLabelText("themes.custom.editor.css")).toBeNull())

    await act(async () => {
      await setTheme("plain")
    })
    await act(async () => {
      releaseList()
      await waitFor(() => expect(getThemeById("custom:draft")).toBeDefined())
    })
    await act(async () => {})

    expect(storedThemeId()).toBe("plain")
    expect(document.documentElement.getAttribute("data-theme")).toBe("plain")
  })
})
