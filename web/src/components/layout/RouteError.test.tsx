/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  translation: { t: (key: string) => key },
  reportsAvailable: false,
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => mocks.translation,
}))

vi.mock("@/hooks/useProblemReportsAvailable", () => ({
  useProblemReportsAvailable: () => mocks.reportsAvailable,
}))

import { RouteError } from "./RouteError"

describe("RouteError", () => {
  it.each([
    [true, 1],
    [false, 0],
  ])("with problem reports available %s, offers %i report buttons", (available, buttons) => {
    mocks.reportsAvailable = available

    render(<RouteError error={new Error("boom")} reset={() => {}} />)

    expect(screen.getByRole("alert").textContent).toBe("boom")
    expect(screen.queryAllByRole("button", { name: "routeError.report" })).toHaveLength(buttons)
  })
})
