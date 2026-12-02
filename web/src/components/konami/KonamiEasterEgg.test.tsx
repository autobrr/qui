/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { _resetClientSettingsForTests, applyServerSettings, seedAndMarkReady } from "@/lib/client-settings"
import { KonamiEasterEgg } from "./KonamiEasterEgg"
import { resetRabbitRun, useRabbitRun } from "./rabbit-run-store"

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string, values?: { score: number }) => (values ? `${key} ${values.score}` : key) }),
}))

const KONAMI_KEYS = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "b", "a"]

function enterKonamiCode() {
  for (const key of KONAMI_KEYS) {
    fireEvent.keyDown(window, { key })
  }
}

function retroIsOn(): boolean {
  return document.querySelector("[data-konami-retro]") !== null
}

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  vi.stubGlobal("requestAnimationFrame", () => 1)
  vi.stubGlobal("cancelAnimationFrame", () => {})
  act(() => resetRabbitRun())
})

describe("KonamiEasterEgg", () => {
  it("shows nothing before the code", () => {
    render(<KonamiEasterEgg />)

    expect(retroIsOn()).toBe(false)
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("turns the retro look on and opens the game on the code", () => {
    render(<KonamiEasterEgg />)

    enterKonamiCode()

    expect(retroIsOn()).toBe(true)
    expect(screen.getByRole("dialog", { name: "konami.title" })).toBeTruthy()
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

  it("puts the rabbit back at the start when the game closes", () => {
    const game = renderHook(() => useRabbitRun())
    render(<KonamiEasterEgg />)
    enterKonamiCode()
    fireEvent.pointerDown(screen.getByTestId("rabbit-run-field"))

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })

    expect(game.result.current.phase).toBe("ready")
  })
})
