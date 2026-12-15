/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, renderHook } from "@testing-library/react"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it, vi } from "vitest"

import { BELOW_LG_QUERY, MOBILE_QUERY, NARROW_PHONE_QUERY, SIDEWAYS_PHONE_QUERY, useIsMobile, useMediaQuery } from "./useMediaQuery"

const ROOT_FONT_PX = 16
const tailwindTheme = readFileSync(createRequire(import.meta.url).resolve("tailwindcss/theme.css"), "utf8")
const appCss = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../index.css"), "utf8")

function tailwindBreakpoint(name: string): string {
  const value = new RegExp(`--breakpoint-${name}:\\s*([\\d.]+rem);`).exec(tailwindTheme)?.[1]
  if (value === undefined) throw new Error(`tailwindcss/theme.css has no --breakpoint-${name}`)
  return value
}

interface Viewport {
  width: number
  height: number
  coarse: boolean
}

function compare(value: number, operator: string, edge: number): boolean {
  switch (operator) {
    case "<": return value < edge
    case "<=": return value <= edge
    case ">": return value > edge
    default: return value >= edge
  }
}

function matchesFeature(viewport: Viewport, feature: string): boolean {
  const pointer = /^\(\s*pointer\s*:\s*(coarse|fine)\s*\)$/.exec(feature)
  if (pointer) return viewport.coarse === (pointer[1] === "coarse")
  const range = /^\(\s*(width|height)\s*(<=?|>=?)\s*([\d.]+)(rem|px)\s*\)$/.exec(feature)
  if (range) {
    const edge = Number(range[3]) * (range[4] === "rem" ? ROOT_FONT_PX : 1)
    return compare(range[1] === "width" ? viewport.width : viewport.height, range[2], edge)
  }
  const legacy = /^\(\s*(max|min)-(width|height)\s*:\s*([\d.]+)px\s*\)$/.exec(feature)
  if (legacy) {
    const value = legacy[2] === "width" ? viewport.width : viewport.height
    return compare(value, legacy[1] === "max" ? "<=" : ">=", Number(legacy[3]))
  }
  throw new Error(`the fake matchMedia does not read ${feature}`)
}

function matches(viewport: Viewport, query: string): boolean {
  return query.trim().split(/\s+and\s+/).every((feature) => matchesFeature(viewport, feature))
}

function breakpointOn(width: number, name: string): boolean {
  return matches({ width, height: 900, coarse: false }, `(width >= ${tailwindBreakpoint(name)})`)
}

function widthsAround(edge: number): number[] {
  return [edge / 2, edge - 1, edge - 0.73, edge - 0.5, edge - 0.01, edge, edge + 0.5, edge * 2]
}

describe("width queries", () => {
  it.each([
    ["NARROW_PHONE_QUERY", NARROW_PHONE_QUERY, "sm", 640],
    ["MOBILE_QUERY", MOBILE_QUERY, "md", 768],
    ["BELOW_LG_QUERY", BELOW_LG_QUERY, "lg", 1024],
  ])("%s matches exactly where Tailwind %s: classes are off", (_, query, breakpoint, edge) => {
    for (const width of widthsAround(edge)) {
      expect({ width, matches: matches({ width, height: 900, coarse: false }, query) }).toEqual({ width, matches: !breakpointOn(width, breakpoint) })
    }
  })

  it("SIDEWAYS_PHONE_QUERY matches a short touch screen exactly where Tailwind lg: classes are off", () => {
    for (const width of widthsAround(1024)) {
      expect({ width, matches: matches({ width, height: 400, coarse: true }, SIDEWAYS_PHONE_QUERY) }).toEqual({ width, matches: !breakpointOn(width, "lg") })
    }
  })

  it("the sideways: CSS variant matches the same screens as SIDEWAYS_PHONE_QUERY", () => {
    const variant = /@custom-variant\s+sideways\s*\(\s*@media\s+([\s\S]+?)\s*\)\s*;/.exec(appCss)?.[1]
    if (variant === undefined) throw new Error("index.css has no sideways: variant")
    for (const width of widthsAround(1024)) {
      for (const height of [400, 499, 499.5, 500, 900]) {
        for (const coarse of [true, false]) {
          const viewport = { width, height, coarse }
          expect({ viewport, matches: matches(viewport, variant) }).toEqual({ viewport, matches: matches(viewport, SIDEWAYS_PHONE_QUERY) })
        }
      }
    }
  })
})

describe("useIsMobile", () => {
  it.each([390, 767, 767.27, 767.5, 767.99, 768, 1440])("at %s px wide, is true exactly when Tailwind md: classes are off", (width) => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: matches({ width, height: 900, coarse: false }, query),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))

    const { result } = renderHook(() => useIsMobile())

    expect(result.current).toBe(!breakpointOn(width, "md"))
  })
})

describe("useMediaQuery subscription stability", () => {
  it("follows a change of the media query result with one listener that survives rerenders", () => {
    const listeners = new Set<() => void>()
    let matches = false
    const addEventListener = vi.fn((_type: string, listener: () => void) => listeners.add(listener))
    const removeEventListener = vi.fn((_type: string, listener: () => void) => listeners.delete(listener))
    vi.stubGlobal("matchMedia", (query: string) => ({
      get matches() { return query === MOBILE_QUERY && matches },
      media: query,
      addEventListener,
      removeEventListener,
    }))

    const { result, rerender, unmount } = renderHook(({ query }) => useMediaQuery(query), {
      initialProps: { query: MOBILE_QUERY },
    })
    for (let i = 0; i < 10; i++) {
      rerender({ query: MOBILE_QUERY })
    }
    expect(addEventListener).toHaveBeenCalledTimes(1)
    expect(result.current).toBe(false)

    matches = true
    act(() => listeners.forEach((listener) => listener()))
    expect(result.current).toBe(true)

    rerender({ query: NARROW_PHONE_QUERY })
    expect(result.current).toBe(false)
    expect(listeners.size).toBe(1)

    unmount()
    expect(listeners.size).toBe(0)
  })
})
