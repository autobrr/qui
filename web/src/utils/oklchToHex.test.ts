/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"
import { oklchToHex } from "./oklchToHex"

describe("oklchToHex", () => {
  it("converts minimal dark and light oklch backgrounds to hex", () => {
    expect(oklchToHex("oklch(0.1450 0 0)")).toBe("#0a0a0a")
    expect(oklchToHex("oklch(1 0 0)")).toBe("#ffffff")
    expect(oklchToHex("oklch(0 0 0)")).toBe("#000000")
    expect(oklchToHex("oklch(0.98 0 0)")).toBe("#f8f8f8")
  })

  it("converts chromatic oklch colors and percentage lightness", () => {
    expect(oklchToHex("oklch(50% 0 0)")).toBe("#636363")
    expect(oklchToHex("oklch(0.24 0.02 280)")).toMatch(/^#[0-9a-f]{6}$/)
  })

  it("passes through hex and rgb colors", () => {
    expect(oklchToHex("#1F1F28")).toBe("#1f1f28")
    expect(oklchToHex("#abc")).toBe("#aabbcc")
    expect(oklchToHex("rgb(31, 31, 40)")).toBe("#1f1f28")
  })
})
