/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"
import { rabbitShape } from "./rabbit-shape"

const RESTING = { front: 0, hind: 0, turn: 0 }

function middleOf(outline: string): number {
  const across = [...outline.matchAll(/(-?\d+) -?\d+/g)].map((point) => Number(point[1]))
  return across.reduce((sum, x) => sum + x, 0) / across.length
}

describe("rabbitShape", () => {
  it("keeps the resting rabbit on the ground", () => {
    expect(rabbitShape(RESTING).lift).toBe(0)
  })

  it("draws one closed outline", () => {
    expect(rabbitShape(RESTING).outline).toMatch(/^M[^M]+z$/)
  })

  it("reaches the front paw toward the nose and leaves the rabbit on the ground", () => {
    const reaching = rabbitShape({ ...RESTING, front: 1 })

    expect(middleOf(reaching.outline)).toBeGreaterThan(middleOf(rabbitShape(RESTING).outline))
    expect(reaching.lift).toBe(0)
  })

  it("pushes the hind foot toward the tail and lifts the rabbit to keep the foot on the ground", () => {
    const pushing = rabbitShape({ ...RESTING, hind: 1 })

    expect(middleOf(pushing.outline)).toBeLessThan(middleOf(rabbitShape(RESTING).outline))
    expect(pushing.lift).toBeGreaterThan(5)
    expect(rabbitShape({ ...RESTING, hind: 0.5 }).lift).toBeGreaterThan(0)
  })

  it("moves a leg further the further it reaches", () => {
    const half = middleOf(rabbitShape({ ...RESTING, front: 0.5 }).outline)

    expect(half).toBeGreaterThan(middleOf(rabbitShape(RESTING).outline))
    expect(half).toBeLessThan(middleOf(rabbitShape({ ...RESTING, front: 1 }).outline))
  })

  it("lowers the rabbit onto whatever is left on the ground when the hind feet tuck up", () => {
    expect(rabbitShape({ ...RESTING, hind: -0.5 }).lift).toBeLessThan(0)
  })

  it("stands the rabbit on a front paw that reaches down while it tips forward with the hind feet tucked", () => {
    const tipped = { front: 0, hind: -0.45, turn: 11 }

    expect(rabbitShape({ ...tipped, front: 0.7 }).lift).toBeGreaterThan(rabbitShape(tipped).lift)
  })

  it("stretches the front leg as it reaches, so a longer reach stands the rabbit higher", () => {
    const down = { front: 0.74, hind: -0.45, turn: 0 }
    const unstretched = rabbitShape({ ...down, front: 0 }).lift

    expect(rabbitShape(down).lift - unstretched).toBeGreaterThan(5)
  })

  it("keeps the lowest foot on the ground when the rabbit tips back or forward", () => {
    expect(rabbitShape({ ...RESTING, turn: -20 }).lift).toBeGreaterThan(0)
    expect(rabbitShape({ ...RESTING, turn: 20 }).lift).toBeLessThan(0)
  })

  it("lifts a rabbit that lies on its back high enough to keep its ears above the ground", () => {
    expect(rabbitShape({ ...RESTING, turn: 180 }).lift).toBeGreaterThan(50)
  })
})
