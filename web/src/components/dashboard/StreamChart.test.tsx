/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"

import "@/i18n"
import { StreamChart } from "./StreamChart"

afterEach(cleanup)

it("labels a recording gap in words in its first render", () => {
  render(<StreamChart kind="bars" label="Transfer" layers={[{ layer: 0, up: [1, 0, 1], down: [0, 0, 0] }]} gaps={[0, 1800, 0]} />)

  expect(screen.getByText("gap 30m")).toBeTruthy()
})
