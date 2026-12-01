/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { renderHook } from "@testing-library/react"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { describe, expect, it, vi } from "vitest"

import { useIsMobile } from "./useMediaQuery"

const ROOT_FONT_PX = 16
const tailwindTheme = readFileSync(createRequire(import.meta.url).resolve("tailwindcss/theme.css"), "utf8")
const tailwindMd = /--breakpoint-md:\s*([\d.]+rem);/.exec(tailwindTheme)?.[1]

function matchesAtWidth(width: number, query: string): boolean {
  const range = /^\(width (<=?|>=?) ([\d.]+)rem\)$/.exec(query)
  if (range) {
    const edge = Number(range[2]) * ROOT_FONT_PX
    switch (range[1]) {
      case "<": return width < edge
      case "<=": return width <= edge
      case ">": return width > edge
      default: return width >= edge
    }
  }
  const legacy = /^\((max|min)-width: ([\d.]+)px\)$/.exec(query)
  if (legacy) {
    const edge = Number(legacy[2])
    return legacy[1] === "max" ? width <= edge : width >= edge
  }
  throw new Error(`the fake matchMedia does not read ${query}`)
}

function stubViewportWidth(width: number) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matchesAtWidth(width, query),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

describe("useIsMobile", () => {
  it.each([390, 767, 767.27, 767.5, 767.99, 768, 1440])("at %s px wide, is true exactly when Tailwind md: classes are off", (width) => {
    stubViewportWidth(width)
    const mdOn = matchesAtWidth(width, `(width >= ${tailwindMd})`)

    const { result } = renderHook(() => useIsMobile())

    expect(result.current).toBe(!mdOn)
  })
})
