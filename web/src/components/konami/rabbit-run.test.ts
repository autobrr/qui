/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"
import {
  FIELD_WIDTH,
  OBSTACLE,
  RABBIT_SIZE,
  RABBIT_X,
  RESTART_MS,
  SHIELD_COST,
  jumpRabbitRun,
  newRabbitRun,
  scoreOf,
  speedAt,
  stepRabbitRun,
  type ObstacleKind,
  type RabbitRun
} from "./rabbit-run"

const FRAME_MS = 16
const LONGEST_FRAME_MS = 50
const REACTION_MS = 300
const LONGEST_JUMP_FRAMES = 200
const LONGEST_RUN_FRAMES = 60_000
const WARM_UP = 1000
const LATE = 1_000_000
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

function inOrder(...values: number[]): () => number {
  let calls = 0
  return () => values[calls++]
}

function planAfterSpawn(distance: number, random: () => number, entering: ObstacleKind = "turtle", spawned = 0): { gapSeconds: number; nextKind: ObstacleKind } {
  const game = stepRabbitRun(running({ distance, spawned, nextObstacle: 0.1, nextKind: entering }), FRAME_MS, random)
  return { gapSeconds: game.nextObstacle / speedAt(distance), nextKind: game.nextKind }
}

function untilLanded(jumping: RabbitRun): { game: RabbitRun; frames: number } {
  let game = jumping
  let frames = 0
  do {
    game = stepRabbitRun(game, FRAME_MS, never)
    frames += 1
  } while (game.phase === "running" && game.height > 0 && frames < LONGEST_JUMP_FRAMES)
  return { game, frames }
}

function airSeconds(): number {
  return (untilLanded(jumpRabbitRun(running())).frames * FRAME_MS) / 1000
}

function hasPassed(game: RabbitRun, id: number): boolean {
  return !game.obstacles.some((obstacle) => obstacle.id === id && obstacle.x + OBSTACLE[obstacle.kind].width > RABBIT_X)
}

function runWithReaction(reactionMs: number, untilScore: number, random: () => number, frameMs = FRAME_MS) {
  const seenMs = new Map<number, number>()
  const met = new Set<ObstacleKind>()
  let shieldHits = 0
  let game = jumpRabbitRun(newRabbitRun())
  for (let frames = 0; frames < LONGEST_RUN_FRAMES && game.phase === "running" && scoreOf(game) < untilScore; frames += 1) {
    const next = game.obstacles.find((obstacle) => !hasPassed(game, obstacle.id))
    if (next && next.kind !== "bat" && game.height === 0 && (seenMs.get(next.id) ?? 0) >= reactionMs) {
      const approach = next.x + OBSTACLE[next.kind].width / 2 - (RABBIT_X + RABBIT_SIZE / 2)
      if (approach <= speedAt(game.distance) * 0.32) game = jumpRabbitRun(game)
    }
    const carrots = game.carrots
    game = stepRabbitRun(game, frameMs, random)
    if (game.carrots < carrots) shieldHits += 1
    for (const obstacle of game.obstacles) {
      seenMs.set(obstacle.id, (seenMs.get(obstacle.id) ?? 0) + frameMs)
      met.add(obstacle.kind)
    }
  }
  return { game, met, shieldHits }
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

  it("queues a jump just before landing and forgets a tap made too early", () => {
    const near = jumpRabbitRun(running({ height: 2, lift: -60 }))
    const early = jumpRabbitRun(running({ height: 10, lift: -15 }))

    expect(stepFor(near, 80).height).toBeGreaterThan(0)
    expect(stepFor(early, 300).height).toBe(0)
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

  it("collects each carrot once, only when the jump reaches it", () => {
    const obstacles = [{ id: 1, kind: "snail" as const, x: RABBIT_X + 3 }]
    const high = running({ height: 11, obstacles })
    const low = running({ height: 10, obstacles })

    expect(stepFor(high, 96).carrots).toBe(1)
    expect(stepFor(low, 96).carrots).toBe(0)
  })

  it("earns a shield in three jumps, spends it on one collision and loses on the next", () => {
    let game = running()
    for (let id = 1; id <= 3; id += 1) {
      game = stepFor(jumpRabbitRun({ ...game, obstacles: [{ id, kind: "turtle", x: 27 }] }), 800)
      expect(game.carrots).toBe(id)
    }
    const hit = { id: 4, kind: "stack" as const, x: RABBIT_X }
    const saved = stepRabbitRun({ ...game, obstacles: [hit] }, FRAME_MS, never)
    expect(saved).toMatchObject({ phase: "running", carrots: 0, obstacles: [] })

    const crashed = stepRabbitRun({ ...saved, obstacles: [{ ...hit, id: 5 }] }, FRAME_MS, never)
    expect(crashed.phase).toBe("over")
    expect(crashed.best).toBe(Math.floor(crashed.distance / 10))
  })

  it.each([0, 1, SHIELD_COST - 1])("ends a run with %i carrots on contact without carrying them into the next run", (carrots) => {
    const game = running({ carrots, obstacles: [{ id: 1, kind: "snail", x: RABBIT_X }] })
    const hit = stepRabbitRun(game, FRAME_MS, never)
    expect(hit.phase).toBe("over")
    expect(jumpRabbitRun(stepFor(hit, RESTART_MS)).carrots).toBe(0)
  })

  it("carries a jump over the largest obstacle and back to the ground", () => {
    let game = jumpRabbitRun(running())
    let highest = 0
    for (let frames = 0; frames < LONGEST_JUMP_FRAMES && (game.height > 0 || frames === 0); frames += 1) {
      game = stepRabbitRun(game, FRAME_MS, never)
      highest = Math.max(highest, game.height)
    }

    expect(highest).toBeGreaterThan(Math.max(...Object.values(OBSTACLE).map((size) => size.height)))
    expect(game.height).toBe(0)
    expect(game.phase).toBe("running")
  })

  it("moves the rabbit forward and counts the distance as the score", () => {
    const game = stepFor(running(), 1000)

    expect(game.distance).toBeGreaterThan(speedAt(0) * 0.9)
    expect(scoreOf(game)).toBe(Math.floor(game.distance / 10))
  })

  it("sends in the planned obstacle at the right edge when the gap runs out", () => {
    const game = stepRabbitRun(running({ nextObstacle: 0.1, nextKind: "turtle" }), FRAME_MS, snail)

    expect(game.obstacles).toHaveLength(1)
    expect(game.obstacles[0].kind).toBe("turtle")
    expect(game.obstacles[0].x).toBeGreaterThan(FIELD_WIDTH - 2)
    expect(game.nextObstacle).toBeGreaterThan(0)
  })

  it.each([
    { name: "a turtle", random: turtle, kind: "turtle" },
    { name: "a snail", random: snail, kind: "snail" },
  ])("plans $name for the next gap", ({ random, kind }) => {
    expect(planAfterSpawn(0, random).nextKind).toBe(kind)
  })

  it("introduces a bat and a stack in the same order on every course", () => {
    for (const roll of [0, 0.5, 0.999]) {
      const kinds = Array.from({ length: 7 }, (_, spawned) => planAfterSpawn(0, () => roll, "snail", spawned).nextKind)
      expect(kinds.filter(kind => kind === "bat" || kind === "stack")).toEqual(["bat", "stack"])
    }
    expect(planAfterSpawn(LATE, snail, "bat", 8).nextKind).not.toBe("bat")
  })

  it.each([
    { height: 0, phase: "running" },
    { height: 11, phase: "over" },
  ])("passes under a bat on the ground and crashes when jumping at height $height", ({ height, phase }) => {
    const game = running({ height, obstacles: [{ id: 5, kind: "bat", x: RABBIT_X }] })

    expect(stepRabbitRun(game, FRAME_MS, never)).toMatchObject({ phase, carrots: 0 })
  })

  it("clears a stack without charging the shield", () => {
    const game = running({ height: 11, obstacles: [{ id: 8, kind: "stack", x: RABBIT_X }] })

    expect(stepRabbitRun(game, FRAME_MS, never)).toMatchObject({ phase: "running", carrots: 0 })
  })

  it("leaves shorter and more even gaps between obstacles as the run goes on", () => {
    const early = { shortest: planAfterSpawn(0, turtle).gapSeconds, longest: planAfterSpawn(0, snail).gapSeconds }
    const late = { shortest: planAfterSpawn(LATE, inOrder(0.5, 0)).gapSeconds, longest: planAfterSpawn(LATE, inOrder(0.5, 0.999)).gapSeconds }

    expect(late.shortest).toBeLessThan(early.shortest)
    expect(late.longest - late.shortest).toBeLessThan(0.8 * (early.longest - early.shortest))
  })

  it("leaves time to land and jump again in the shortest gap of a long run", () => {
    const shortest = planAfterSpawn(LATE, inOrder(0.5, 0)).gapSeconds

    expect(shortest).toBeGreaterThan(airSeconds() + 0.05)
    expect(planAfterSpawn(2 * LATE, inOrder(0.5, 0)).gapSeconds).toBe(shortest)
  })

  it("gives a stack more room on both sides than the shortest gap", () => {
    const shortest = planAfterSpawn(LATE, inOrder(0.5, 0)).gapSeconds

    expect(planAfterSpawn(LATE, inOrder(0, 0), "turtle", 8).gapSeconds).toBeGreaterThan(shortest)
    expect(planAfterSpawn(LATE, inOrder(0.5, 0), "stack").gapSeconds).toBeGreaterThan(shortest)
  })

  it("moves an obstacle left and drops it past the left edge", () => {
    const start = running({ height: 30, lift: 200, obstacles: [{ id: 1, kind: "snail", x: 3 }] })

    const moved = stepRabbitRun(start, FRAME_MS, never)
    const gone = stepFor(start, 400)

    expect(moved.obstacles[0].x).toBeLessThan(3)
    expect(gone.obstacles).toEqual([])
  })

  it.each([
    { name: "takes the score of the run as the best score when it beats the older one", distance: 990, best: 12, expected: 99 },
    { name: "keeps an older best score that the run did not beat", distance: 20, best: 500, expected: 500 },
  ])("ends the run when the rabbit meets an obstacle on the ground, and $name", ({ distance, best, expected }) => {
    const game = stepRabbitRun(running({ distance, best, obstacles: [{ id: 1, kind: "snail", x: RABBIT_X + 2 }] }), FRAME_MS, never)

    expect(game.phase).toBe("over")
    expect(game.best).toBe(expected)
  })

  it.each([
    { kind: "turtle", phase: "running" },
    { kind: "stack", phase: "over" },
  ] as const)("carries the rabbit above a turtle, but not above a stack, at the height of a turtle: $kind", ({ kind, phase }) => {
    const game = stepRabbitRun(running({ height: OBSTACLE.turtle.height, lift: 0, obstacles: [{ id: 1, kind, x: RABBIT_X }] }), FRAME_MS, never)

    expect(game.phase).toBe(phase)
  })

  it.each([
    { kind: "snail", ms: 33 },
    { kind: "turtle", ms: LONGEST_FRAME_MS },
  ] as const)("ends the run when a $kind passes the rabbit on the ground in one slow frame of $ms ms at top speed", ({ kind, ms }) => {
    const game = stepRabbitRun(running({ distance: LATE, obstacles: [{ id: 1, kind, x: RABBIT_X + RABBIT_SIZE }] }), ms, never)

    expect(game.phase).toBe("over")
  })

  it("leaves the obstacle that ended the run at the rabbit when the frame was slow", () => {
    const game = stepRabbitRun(running({ distance: LATE, obstacles: [{ id: 1, kind: "turtle", x: RABBIT_X + RABBIT_SIZE }] }), LONGEST_FRAME_MS, never)

    expect(game.obstacles.map((obstacle) => obstacle.x > RABBIT_X)).toEqual([true])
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

  it.each([FRAME_MS, 33, LONGEST_FRAME_MS])("allows timed jumps to pass top speed without using a shield at %i ms per frame", (frameMs) => {
    for (const seed of [1, 2, 3]) {
      const run = runWithReaction(150, 1200, seededRandom(seed), frameMs)

      expect(run.game.phase).toBe("running")
      expect(run.shieldHits).toBe(0)
      expect(speedAt(run.game.distance)).toBe(speedAt(LATE))
      expect([...run.met].sort()).toEqual(["bat", "snail", "stack", "turtle"])
    }
  })

  it.each([1, 2, 3])("gives a 300 ms reaction time a playable start and outruns it before 1,000 with seed %i", (seed) => {
    const run = runWithReaction(REACTION_MS, 1000, seededRandom(seed))

    expect(run.game.phase).toBe("over")
    expect(scoreOf(run.game)).toBeGreaterThan(300)
  })

  it("shows a stack early enough at top speed for a rabbit that jumps as soon as it can", () => {
    const seen = stepRabbitRun(running({ distance: 80_000, obstacles: [{ id: 1, kind: "stack", x: FIELD_WIDTH }] }), FRAME_MS, never)

    const { game } = untilLanded(jumpRabbitRun(seen))

    expect(game.phase).toBe("running")
    expect(game.height).toBe(0)
    expect(hasPassed(game, 1)).toBe(true)
  })
})

describe("speedAt", () => {
  it("grows with the distance up to a limit", () => {
    expect(speedAt(1000)).toBeGreaterThan(speedAt(0))
    expect(speedAt(LATE)).toBe(speedAt(2 * LATE))
  })

  it("keeps growing after the warm-up, but more slowly", () => {
    const inWarmUp = speedAt(WARM_UP) - speedAt(0)
    const afterWarmUp = speedAt(2 * WARM_UP) - speedAt(WARM_UP)

    expect(afterWarmUp).toBeGreaterThan(0)
    expect(afterWarmUp).toBeLessThan(inWarmUp / 2)
  })
})
