/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { Elapsed } from "./Elapsed"

const i18n = vi.hoisted(() => ({
  t: (key: string, options?: { time?: string }) => `${key} ${options?.time ?? ""}`,
}))
vi.mock("react-i18next", () => ({ useTranslation: () => i18n }))

afterEach(() => {
  vi.useRealTimers()
})

describe("Elapsed", () => {
  it("counts the seconds and then the minutes since it mounted", () => {
    vi.useFakeTimers()
    render(<Elapsed />)
    expect(screen.getByText("application.elapsed.clock 0:00")).toBeTruthy()

    act(() => {
      vi.advanceTimersByTime(7_000)
    })
    expect(screen.getByText("application.elapsed.clock 0:07")).toBeTruthy()

    act(() => {
      vi.advanceTimersByTime(58_000)
    })
    expect(screen.getByText("application.elapsed.clock 1:05")).toBeTruthy()
  })
})
