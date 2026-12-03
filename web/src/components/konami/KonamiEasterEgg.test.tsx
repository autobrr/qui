/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { registerBuiltinThemes } from "@/config/themes"
import { _resetClientSettingsForTests, applyServerSettings, seedAndMarkReady } from "@/lib/client-settings"
import { endCustomThemePreview, previewCustomTheme } from "@/lib/custom-theme-preview"
import { setTheme, setThemeMode } from "@/utils/theme"
import { KonamiEasterEgg } from "./KonamiEasterEgg"
import { useRabbitRun } from "./rabbit-run-store"

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string, values?: { score: number }) => (values ? `${key} ${values.score}` : key) }),
}))

const ANIMATION_END_IN_JSDOM = "webkitAnimationEnd"
const KONAMI_KEYS = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "b", "a"]
const MINIMAL_IN_LIGHT_MODE = { theme: "minimal", dark: false }
const PHOSPHOR = { theme: "Phosphor", dark: true }
const DRAFT = "/* @name: Draft */ :root { --background: red; } .dark { --background: maroon; }"

function pressKonamiKeys() {
  for (const key of KONAMI_KEYS) {
    fireEvent.keyDown(window, { key })
  }
}

function fadeLayer(): Element | null {
  return document.querySelector("[data-konami-fade]")
}

function endFade() {
  const fade = fadeLayer()
  if (fade) fireEvent(fade, new Event(ANIMATION_END_IN_JSDOM, { bubbles: true }))
}

function enterKonamiCode() {
  pressKonamiKeys()
  endFade()
}

function retroIsOn(): boolean {
  return document.querySelector("[data-konami-retro]") !== null
}

function shownLook(): { theme: string | null; dark: boolean } {
  const previewed = document.getElementById("custom-theme-style")?.textContent ?? ""
  return {
    theme: /@name: (\w+)/.exec(previewed)?.[1] ?? document.documentElement.getAttribute("data-theme"),
    dark: document.documentElement.classList.contains("dark"),
  }
}

beforeEach(async () => {
  localStorage.clear()
  _resetClientSettingsForTests()
  vi.stubGlobal("requestAnimationFrame", () => 1)
  vi.stubGlobal("cancelAnimationFrame", () => {})
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
  registerBuiltinThemes([{ id: "minimal", name: "Minimal", cssVars: { light: { "--background": "white" }, dark: { "--background": "black" } } }])
  await setTheme("minimal", "light")
})

afterEach(async () => {
  await endCustomThemePreview()
})

describe("KonamiEasterEgg", () => {
  it("shows nothing before the code", () => {
    render(<KonamiEasterEgg />)

    expect(retroIsOn()).toBe(false)
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("fades to black on the code, and waits for the fade before it turns the retro look on", () => {
    render(<KonamiEasterEgg />)

    pressKonamiKeys()

    expect(fadeLayer()).not.toBeNull()
    expect(retroIsOn()).toBe(false)
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("takes the fade away when the retro look turns on", () => {
    render(<KonamiEasterEgg />)

    enterKonamiCode()

    expect(fadeLayer()).toBeNull()
  })

  it("turns the retro look on and opens the game on the code", () => {
    render(<KonamiEasterEgg />)

    enterKonamiCode()

    expect(retroIsOn()).toBe(true)
    expect(screen.getByRole("dialog", { name: "konami.title" })).toBeTruthy()
  })

  it("keeps the theme of the user during the fade, and shows the Phosphor theme in its dark look when the fade ends", () => {
    render(<KonamiEasterEgg />)

    pressKonamiKeys()
    const duringFade = shownLook()
    endFade()

    expect([duringFade, shownLook()]).toEqual([MINIMAL_IN_LIGHT_MODE, PHOSPHOR])
  })

  it("keeps the retro look when the game closes, and opens the game again on the next code", () => {
    render(<KonamiEasterEgg />)
    enterKonamiCode()

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(retroIsOn()).toBe(true)

    enterKonamiCode()
    expect(screen.getByRole("dialog")).toBeTruthy()
  })

  it.each([
    { pick: "a theme", choose: () => setTheme("minimal"), look: MINIMAL_IN_LIGHT_MODE },
    { pick: "a mode", choose: () => setThemeMode("dark"), look: { theme: "minimal", dark: true } },
  ])("turns the retro look off, closes the game, and shows the pick when the user picks $pick", async ({ choose, look }) => {
    render(<KonamiEasterEgg />)
    enterKonamiCode()

    await act(choose)

    expect(retroIsOn()).toBe(false)
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(shownLook()).toEqual(look)
  })

  it("keeps the retro look and the Phosphor theme when the theme changes without a pick of the user", async () => {
    render(<KonamiEasterEgg />)
    enterKonamiCode()

    await act(() => setTheme("minimal", "dark", undefined, true))

    expect(retroIsOn()).toBe(true)
    expect(shownLook()).toEqual(PHOSPHOR)
  })

  it.each([
    { name: "shows a preview of its own", takeOver: async () => void previewCustomTheme(DRAFT), look: { theme: "Draft", dark: false } },
    { name: "ends the preview", takeOver: () => endCustomThemePreview(), look: MINIMAL_IN_LIGHT_MODE },
  ])("turns the retro look off when the theme editor $name", async ({ takeOver, look }) => {
    render(<KonamiEasterEgg />)
    enterKonamiCode()

    await act(takeOver)

    expect(retroIsOn()).toBe(false)
    expect(shownLook()).toEqual(look)
  })

  it("leaves a preview of the theme editor alone when the user picks a theme with the retro look off", async () => {
    render(<KonamiEasterEgg />)
    previewCustomTheme(DRAFT)

    await act(() => setTheme("minimal"))

    expect(shownLook().theme).toBe("Draft")
  })

  it("stops the fade when the user picks a theme before it ends", async () => {
    render(<KonamiEasterEgg />)
    pressKonamiKeys()

    await act(() => setTheme("minimal"))

    expect(fadeLayer()).toBeNull()
    expect(retroIsOn()).toBe(false)
  })

  it("turns the retro look on and opens the game again on the next code after a pick", async () => {
    render(<KonamiEasterEgg />)
    enterKonamiCode()
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    enterKonamiCode()
    await act(() => setTheme("minimal"))

    enterKonamiCode()

    expect(retroIsOn()).toBe(true)
    expect(screen.getByRole("dialog", { name: "konami.title" })).toBeTruthy()
  })

  it("shows the theme of the user again when the page unmounts, and keeps the retro look off when the page mounts again", async () => {
    const first = render(<KonamiEasterEgg />)
    enterKonamiCode()

    await act(async () => first.unmount())
    const afterUnmount = shownLook()
    render(<KonamiEasterEgg />)

    expect(afterUnmount).toEqual(MINIMAL_IN_LIGHT_MODE)
    expect(fadeLayer()).toBeNull()
    expect(retroIsOn()).toBe(false)
  })

  it("opens the game again without a fade when the code comes while the retro look is on", () => {
    render(<KonamiEasterEgg />)
    enterKonamiCode()
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })

    pressKonamiKeys()

    expect(fadeLayer()).toBeNull()
    expect(screen.getByRole("dialog")).toBeTruthy()
  })

  it("fades to black again on the code after a pick", async () => {
    render(<KonamiEasterEgg />)
    enterKonamiCode()
    await act(() => setTheme("minimal"))

    pressKonamiKeys()

    expect(fadeLayer()).not.toBeNull()
    expect(retroIsOn()).toBe(false)
  })

  it.each([
    { name: "the Space key", jump: (field: HTMLElement) => fireEvent.keyDown(field, { key: " " }) },
    { name: "the up arrow", jump: (field: HTMLElement) => fireEvent.keyDown(field, { key: "ArrowUp" }) },
    { name: "a tap", jump: (field: HTMLElement) => fireEvent.pointerDown(field) },
  ])("starts the run on $name", ({ jump }) => {
    const game = renderHook(() => useRabbitRun())
    render(<KonamiEasterEgg />)
    enterKonamiCode()

    jump(screen.getByTestId("rabbit-run-field"))

    expect(game.result.current.phase).toBe("running")
  })

  it("leaves the rabbit standing on a key that does not jump", () => {
    const game = renderHook(() => useRabbitRun())
    render(<KonamiEasterEgg />)
    enterKonamiCode()

    fireEvent.keyDown(screen.getByTestId("rabbit-run-field"), { key: "x" })

    expect(game.result.current.phase).toBe("ready")
  })

  it("shows the best score that was saved on an earlier visit", () => {
    act(() => {
      applyServerSettings({ "qui-rabbit-run-best": "9000" })
      seedAndMarkReady({ "qui-rabbit-run-best": "9000" })
    })
    render(<KonamiEasterEgg />)

    enterKonamiCode()

    expect(screen.getByText("konami.best 9000")).toBeTruthy()
  })

  it.each([
    { name: "the game closes", end: async () => void fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }) },
    { name: "a pick turns the retro look off", end: () => act(() => setTheme("minimal")) },
  ])("puts the rabbit back at the start when $name during a run", async ({ end }) => {
    render(<KonamiEasterEgg />)
    enterKonamiCode()
    fireEvent.pointerDown(screen.getByTestId("rabbit-run-field"))

    await end()

    expect(renderHook(() => useRabbitRun()).result.current.phase).toBe("ready")
  })
})
