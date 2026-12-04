/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, render } from "@testing-library/react"
import { beforeEach, expect, it, vi } from "vitest"
import "@/i18n"
import { TooltipProvider } from "@/components/ui/tooltip"
import { PieceBar } from "./PieceBar"

const palette = { "--success": "green", "--warning": "yellow", "--muted": "gray" }
const fills: string[] = []

beforeEach(() => {
  Object.assign(palette, { "--success": "green", "--warning": "yellow", "--muted": "gray" })
  fills.length = 0
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0)
    return 1
  })
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: (name: keyof typeof palette) => palette[name] }))
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100)
  const context = {
    set fillStyle(value: string) { fills.push(value) },
    beginPath: () => {},
    roundRect: () => {},
    fill: () => {},
    fillRect: () => {},
    globalCompositeOperation: "source-over",
  }
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D)
})

it("paints the pieces in the colors of the new theme after a theme change", () => {
  render(<TooltipProvider><PieceBar pieceStates={[2, 1, 0]} /></TooltipProvider>)
  expect(fills).toContain("green")

  fills.length = 0
  Object.assign(palette, { "--success": "teal", "--warning": "orange", "--muted": "slate" })
  act(() => {
    window.dispatchEvent(new CustomEvent("themechange"))
  })

  expect(fills).toContain("teal")
  expect(fills).not.toContain("green")
})
