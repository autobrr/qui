/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { importProgressReducer } from "../tracker-customizations-import"

describe("importProgressReducer", () => {
  it("counts each answered entry and stops at the total", () => {
    let state = importProgressReducer({ phase: "idle" }, { type: "start", total: 2 })
    expect(state).toEqual({ phase: "running", done: 0, total: 2 })
    state = importProgressReducer(state, { type: "step" })
    state = importProgressReducer(state, { type: "step" })
    state = importProgressReducer(state, { type: "step" })
    expect(state).toEqual({ phase: "running", done: 2, total: 2 })
  })

  it("ignores a step after the import ends", () => {
    const ended = importProgressReducer({ phase: "running", done: 1, total: 1 }, { type: "finish" })
    expect(ended).toEqual({ phase: "idle" })
    expect(importProgressReducer(ended, { type: "step" })).toEqual({ phase: "idle" })
  })
})
