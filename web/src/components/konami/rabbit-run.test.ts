/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"
import {
  FIELD_WIDTH,
  OBSTACLE_SIZE,
  RABBIT_SIZE,
  RABBIT_X,
  RESTART_MS,
  jumpRabbitRun,
  newRabbitRun,
  scoreOf,
  speedAt,
  stepRabbitRun,
  type RabbitRun
} from "./rabbit-run"

const FRAME_MS = 16
const never = () => 0.999
const turtle = () => 0
const snail = () => 0.999

function running(overrides: Partial<RabbitRun> = {}): RabbitRun {
  return { ...jumpRabbitRun(newRabbitRun()), height: 0, lift: 0, nextObstacle: 10_000, ...overrides }
}

function stepFor(game: RabbitRun, ms: number, random: () => number = never): RabbitRun {
  let next = game
  for (let elapsed = 0; elapsed < ms; elapsed += FRAME_MS) {
    next = stepRabbitRun(next, FRAME_MS, random)
  }
  return next
}

function seededRandom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

describe("jumpRabbitRun", () => {
  it("starts the run from the ready rabbit", () => {
    const game = jumpRabbitRun(newRabbitRun())

    expect(game.phase).toBe("running")
    expect(game.lift).toBeGreaterThan(0)
  })

  it("lifts a rabbit on the ground and leaves one in the air alone", () => {
    const onGround = running()
    const inAir = running({ height: 5, lift: 10 })

    expect(jumpRabbitRun(onGround).lift).toBeGreaterThan(0)
    expect(jumpRabbitRun(inAir)).toBe(inAir)
  })

  it("starts a new run only after the rest that follows a crash", () => {
    const crashed = stepRabbitRun(running({ distance: 250, obstacles: [{ id: 1, kind: "turtle", x: RABBIT_X }] }), FRAME_MS, never)
    expect(crashed.phase).toBe("over")
    expect(jumpRabbitRun(crashed)).toBe(crashed)

    const rested = stepFor(crashed, RESTART_MS)
    const again = jumpRabbitRun(rested)

    expect(again.phase).toBe("running")
    expect(again.distance).toBe(0)
    expect(again.obstacles).toEqual([])
    expect(again.best).toBe(scoreOf(crashed))
  })
})

describe("stepRabbitRun", () => {
  it("leaves a ready game as it is", () => {
    const ready = newRabbitRun()

    expect(stepRabbitRun(ready, FRAME_MS, never)).toBe(ready)
  })

  it("carries a jump over the largest obstacle and back to the ground", () => {
    let game = jumpRabbitRun(running())
    let highest = 0
    for (let frames = 0; frames < 200 && (game.height > 0 || frames === 0); frames += 1) {
      game = stepRabbitRun(game, FRAME_MS, never)
      highest = Math.max(highest, game.height)
    }

    expect(highest).toBeGreaterThan(Math.max(...Object.values(OBSTACLE_SIZE)))
    expect(game.height).toBe(0)
    expect(game.phase).toBe("running")
  })

  it("moves the rabbit forward and counts the distance as the score", () => {
    const game = stepFor(running(), 1000)

    expect(game.distance).toBeGreaterThan(speedAt(0) * 0.9)
    expect(scoreOf(game)).toBe(Math.floor(game.distance / 10))
  })

  it.each([
    { name: "a turtle", random: turtle, kind: "turtle" },
    { name: "a snail", random: snail, kind: "snail" },
  ])("sends in $name at the right edge when the gap runs out", ({ random, kind }) => {
    const game = stepRabbitRun(running({ nextObstacle: 0.1 }), FRAME_MS, random)

    expect(game.obstacles).toHaveLength(1)
    expect(game.obstacles[0].kind).toBe(kind)
    expect(game.obstacles[0].x).toBeGreaterThan(FIELD_WIDTH - 2)
    expect(game.nextObstacle).toBeGreaterThan(0)
  })

  it("moves an obstacle left and drops it past the left edge", () => {
    const start = running({ height: 30, lift: 200, obstacles: [{ id: 1, kind: "snail", x: 3 }] })

    const moved = stepRabbitRun(start, FRAME_MS, never)
    const gone = stepFor(start, 400)

    expect(moved.obstacles[0].x).toBeLessThan(3)
    expect(gone.obstacles).toEqual([])
  })

  it("ends the run when the rabbit meets an obstacle on the ground", () => {
    const game = stepRabbitRun(running({ distance: 990, best: 12, obstacles: [{ id: 1, kind: "snail", x: RABBIT_X + 2 }] }), FRAME_MS, never)

    expect(game.phase).toBe("over")
    expect(game.best).toBe(scoreOf(game))
  })

  it("keeps an older best score that the run did not beat", () => {
    const game = stepRabbitRun(running({ distance: 20, best: 500, obstacles: [{ id: 1, kind: "snail", x: RABBIT_X + 2 }] }), FRAME_MS, never)

    expect(game.phase).toBe("over")
    expect(game.best).toBe(500)
  })

  it("lets the rabbit pass above an obstacle", () => {
    const above = OBSTACLE_SIZE.turtle
    const game = stepRabbitRun(running({ height: above, lift: 0, obstacles: [{ id: 1, kind: "turtle", x: RABBIT_X }] }), FRAME_MS, never)

    expect(game.phase).toBe("running")
  })

  it("lets an obstacle that only touches the edge of the rabbit pass", () => {
    const game = stepRabbitRun(running({ obstacles: [{ id: 1, kind: "turtle", x: RABBIT_X + RABBIT_SIZE - 0.5 }] }), 1, never)

    expect(game.phase).toBe("running")
  })

  it("stops the world after a crash", () => {
    const crashed = stepRabbitRun(running({ obstacles: [{ id: 1, kind: "turtle", x: RABBIT_X }] }), FRAME_MS, never)

    const later = stepFor(crashed, 3 * RESTART_MS)

    expect(later.distance).toBe(crashed.distance)
    expect(later.obstacles).toEqual(crashed.obstacles)
    expect(stepRabbitRun(later, FRAME_MS, never)).toBe(later)
  })

  it.each([1, 2, 3, 4, 5])("lets a rabbit that jumps in time run for two minutes with seed %i", (seed) => {
    const random = seededRandom(seed)
    let game = jumpRabbitRun(newRabbitRun())
    for (let elapsed = 0; elapsed < 120_000 && game.phase === "running"; elapsed += FRAME_MS) {
      const reach = RABBIT_X + RABBIT_SIZE + speedAt(game.distance) * 0.1
      if (game.obstacles.some((obstacle) => obstacle.x > RABBIT_X && obstacle.x < reach)) {
        game = jumpRabbitRun(game)
      }
      game = stepRabbitRun(game, FRAME_MS, random)
    }

    expect(game.phase).toBe("running")
    expect(speedAt(game.distance)).toBe(speedAt(Number.MAX_SAFE_INTEGER))
  })
})

describe("speedAt", () => {
  it("grows with the distance up to a limit", () => {
    expect(speedAt(1000)).toBeGreaterThan(speedAt(0))
    expect(speedAt(1_000_000)).toBe(speedAt(2_000_000))
  })
})
