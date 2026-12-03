/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, renderHook } from "@testing-library/react"
import { http, HttpResponse } from "msw"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { server } from "@/test/msw/server"
import { setThemeMode } from "@/utils/theme"
import { tapKonamiEgg, useKonamiEggOn, useKonamiEggOpens } from "./konami-egg"

interface Press {
  key: string
  code: string
}

function arrow(direction: "Up" | "Down" | "Left" | "Right"): Press {
  return { key: `Arrow${direction}`, code: `Arrow${direction}` }
}

const ARROWS = [arrow("Up"), arrow("Up"), arrow("Down"), arrow("Down"), arrow("Left"), arrow("Right"), arrow("Left"), arrow("Right")]
const B = { key: "b", code: "KeyB" }
const A = { key: "a", code: "KeyA" }

function entriesAfter(presses: Press[]): number {
  const { result } = renderHook(() => useKonamiEggOpens())
  const before = result.current
  act(() => {
    for (const press of presses) {
      window.dispatchEvent(new KeyboardEvent("keydown", press))
    }
  })
  return result.current - before
}

describe("useKonamiEggOpens", () => {
  const cases: { name: string; presses: Press[]; entries: number }[] = [
    { name: "counts the code", presses: [...ARROWS, B, A], entries: 1 },
    { name: "counts nothing before the last key", presses: [...ARROWS, B], entries: 0 },
    { name: "counts nothing when a key is out of order", presses: [...ARROWS, A, B], entries: 0 },
    { name: "counts the code after extra presses of the first key", presses: [arrow("Up"), ...ARROWS, B, A], entries: 1 },
    { name: "counts each entry of the code", presses: [...ARROWS, B, A, ...ARROWS, B, A], entries: 2 },
    { name: "reads the letter keys of a layout without Latin letters", presses: [...ARROWS, { key: "и", code: "KeyB" }, { key: "ф", code: "KeyA" }], entries: 1 },
    { name: "reads a typed capital letter where the layout moves its key", presses: [...ARROWS, B, { key: "A", code: "KeyQ" }], entries: 1 },
  ]

  it.each(cases)("$name", ({ presses, entries }) => {
    expect(entriesAfter(presses)).toBe(entries)
  })

  it("reads a key that a focused control keeps to itself", () => {
    const input = document.createElement("input")
    input.addEventListener("keydown", (event) => event.stopPropagation())
    document.body.append(input)
    const { result } = renderHook(() => useKonamiEggOpens())
    const before = result.current

    act(() => {
      for (const press of [...ARROWS, B, A]) {
        input.dispatchEvent(new KeyboardEvent("keydown", { ...press, bubbles: true }))
      }
    })
    input.remove()

    expect(result.current - before).toBe(1)
  })

  it("stops counting after the last reader unmounts", () => {
    const { result, unmount } = renderHook(() => useKonamiEggOpens())
    const before = result.current
    unmount()

    for (const press of [...ARROWS, B, A]) {
      window.dispatchEvent(new KeyboardEvent("keydown", press))
    }

    expect(renderHook(() => useKonamiEggOpens()).result.current).toBe(before)
  })

  it("counts one entry of the code once when two parts of the page read it", () => {
    const first = renderHook(() => useKonamiEggOpens())
    const second = renderHook(() => useKonamiEggOpens())
    const before = first.result.current

    act(() => {
      for (const press of [...ARROWS, B, A]) {
        window.dispatchEvent(new KeyboardEvent("keydown", press))
      }
    })

    expect(first.result.current).toBe(before + 1)
    expect(second.result.current).toBe(before + 1)
  })

  it("keeps the keys pressed so far when a second part of the page starts to read", () => {
    const { result } = renderHook(() => useKonamiEggOpens())
    const before = result.current
    act(() => {
      for (const press of [...ARROWS, B]) {
        window.dispatchEvent(new KeyboardEvent("keydown", press))
      }
    })
    renderHook(() => useKonamiEggOpens())

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", A))
    })

    expect(result.current).toBe(before + 1)
  })

  it("forgets the keys that were pressed before the last reader left", () => {
    const first = renderHook(() => useKonamiEggOpens())
    act(() => {
      for (const press of [...ARROWS, B]) {
        window.dispatchEvent(new KeyboardEvent("keydown", press))
      }
    })
    first.unmount()
    const { result } = renderHook(() => useKonamiEggOpens())
    const before = result.current

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", A))
    })

    expect(result.current).toBe(before)
  })
})

describe("tapKonamiEgg", () => {
  const QUICK = 150
  let clock = 0

  function opensAfter(gaps: number[]): { opens: number; opened: boolean[] } {
    const { result } = renderHook(() => useKonamiEggOpens())
    const before = result.current
    const opened: boolean[] = []
    clock += 60_000
    act(() => {
      for (const gap of gaps) {
        clock += gap
        opened.push(tapKonamiEgg(clock))
      }
    })
    return { opens: result.current - before, opened }
  }

  function taps(count: number, gap = QUICK): number[] {
    return Array.from({ length: count }, () => gap)
  }

  const cases: { name: string; gaps: number[]; opens: number }[] = [
    { name: "opens on the seventh quick tap", gaps: taps(7), opens: 1 },
    { name: "stays shut after six quick taps", gaps: taps(6), opens: 0 },
    { name: "starts a new count with the eighth tap", gaps: taps(8), opens: 1 },
    { name: "opens again after seven more taps", gaps: taps(14), opens: 2 },
    { name: "counts taps that come as slowly as the longest gap", gaps: taps(7, 600), opens: 1 },
    { name: "counts no run of taps that come slower than the longest gap", gaps: taps(7, 601), opens: 0 },
    { name: "starts the count again after a pause", gaps: [...taps(3), 5000, ...taps(5)], opens: 0 },
    { name: "opens on the seventh tap after a pause", gaps: [...taps(3), 5000, ...taps(6)], opens: 1 },
  ]

  it.each(cases)("$name", ({ gaps, opens }) => {
    expect(opensAfter(gaps).opens).toBe(opens)
  })

  it("tells the caller which tap opened the egg", () => {
    expect(opensAfter(taps(8)).opened).toEqual([false, false, false, false, false, false, true, false])
  })

  it("opens for a reader that pressed no key", () => {
    const { result } = renderHook(() => useKonamiEggOpens())
    const before = result.current
    clock += 60_000

    act(() => {
      for (let tap = 0; tap < 7; tap += 1) tapKonamiEgg(clock + tap * QUICK)
    })

    expect(result.current).toBe(before + 1)
  })
})

describe("useKonamiEggOn", () => {
  function enter(how: "the code" | "seven taps") {
    if (how === "the code") {
      for (const press of [...ARROWS, B, A]) window.dispatchEvent(new KeyboardEvent("keydown", press))
      return
    }
    const start = 10_000_000
    for (let tap = 0; tap < 7; tap += 1) tapKonamiEgg(start + tap * 150)
  }

  it.each(["the code", "seven taps"] as const)("turns the egg off on a pick of a mode until %s turns it on again", async (how) => {
    const { result } = renderHook(() => useKonamiEggOn())
    act(() => enter(how))
    const afterEntry = result.current

    await act(() => setThemeMode("dark"))
    const afterPick = result.current
    act(() => enter(how))

    expect([afterEntry, afterPick, result.current]).toEqual([true, false, true])
  })
})

describe("useKonamiEggFound", () => {
  const FOUND_KEY = "qui-konami-found"
  let settings: typeof import("@/lib/client-settings")
  let egg: typeof import("./konami-egg")

  function loadSavedSettings(saved: Record<string, string>) {
    act(() => {
      settings.applyServerSettings(saved)
      settings.seedAndMarkReady(saved)
    })
  }

  function openTheEgg() {
    act(() => {
      for (let tap = 0; tap < 7; tap += 1) egg.tapKonamiEgg(tap * 100)
    })
  }

  beforeEach(async () => {
    localStorage.clear()
    server.use(http.put("*/api/client-settings", () => HttpResponse.json({})))
    vi.resetModules()
    settings = await import("@/lib/client-settings")
    egg = await import("./konami-egg")
  })

  afterEach(() => {
    settings._resetClientSettingsForTests()
  })

  it("saves that the egg was found when it opens", () => {
    loadSavedSettings({})
    const found = renderHook(() => egg.useKonamiEggFound())
    expect(found.result.current).toBe(false)

    openTheEgg()

    expect(localStorage.getItem(FOUND_KEY)).toBe("true")
    expect(found.result.current).toBe(true)
  })

  it("saves nothing before the saved settings load, and saves it once they load", () => {
    const found = renderHook(() => egg.useKonamiEggFound())

    openTheEgg()

    expect(localStorage.getItem(FOUND_KEY)).toBeNull()
    expect(found.result.current).toBe(false)

    loadSavedSettings({})

    expect(localStorage.getItem(FOUND_KEY)).toBe("true")
    expect(found.result.current).toBe(true)
  })

  it("saves nothing when the settings load and the egg has not opened", () => {
    const found = renderHook(() => egg.useKonamiEggFound())

    loadSavedSettings({})

    expect(localStorage.getItem(FOUND_KEY)).toBeNull()
    expect(found.result.current).toBe(false)
  })

  it("shows an egg that was found on an earlier visit", () => {
    const found = renderHook(() => egg.useKonamiEggFound())

    loadSavedSettings({ [FOUND_KEY]: "true" })

    expect(found.result.current).toBe(true)
  })
})
