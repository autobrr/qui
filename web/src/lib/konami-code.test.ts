/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, renderHook } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { useKonamiCodeEntries } from "./konami-code"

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
  const { result } = renderHook(() => useKonamiCodeEntries())
  const before = result.current
  act(() => {
    for (const press of presses) {
      window.dispatchEvent(new KeyboardEvent("keydown", press))
    }
  })
  return result.current - before
}

describe("useKonamiCodeEntries", () => {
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
    const { result } = renderHook(() => useKonamiCodeEntries())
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
    const { result, unmount } = renderHook(() => useKonamiCodeEntries())
    const before = result.current
    unmount()

    for (const press of [...ARROWS, B, A]) {
      window.dispatchEvent(new KeyboardEvent("keydown", press))
    }

    expect(renderHook(() => useKonamiCodeEntries()).result.current).toBe(before)
  })
})
