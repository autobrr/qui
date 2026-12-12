/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"
import { poseOf, type RabbitPose } from "./rabbit-pose"
import { RABBIT_X, jumpRabbitRun, newRabbitRun, stepRabbitRun, type RabbitRun } from "./rabbit-run"
import { rabbitShape } from "./rabbit-shape"

const STEPS = 200

function running(overrides: Partial<RabbitRun> = {}): RabbitRun {
  return { ...jumpRabbitRun(newRabbitRun()), height: 0, lift: 0, nextObstacle: 10_000, ...overrides }
}

function strides(count: number): RabbitPose[] {
  return Array.from({ length: count * STEPS }, (_, step) => poseOf(running({ stride: (step % STEPS) / STEPS })))
}

function standsOn(pose: RabbitPose): "front" | "hind" | "air" {
  if (pose.air > 0) return "air"
  return rabbitShape(pose).lift > rabbitShape({ ...pose, front: 0 }).lift ? "front" : "hind"
}

describe("poseOf", () => {
  it("keeps a waiting rabbit in the pose of the logo", () => {
    expect(poseOf(newRabbitRun())).toEqual({ turn: 0, stretch: 1, air: 0, front: 0, hind: 0, ear: 0, tail: 0 })
  })

  it("points the nose up on the way up and down on the way down", () => {
    expect(poseOf(running({ height: 3, lift: 50 })).turn).toBeLessThan(0)
    expect(poseOf(running({ height: 3, lift: -50 })).turn).toBeGreaterThan(0)
  })

  it("pushes off with the hind legs and lands on the front legs", () => {
    const rising = poseOf(running({ height: 1, lift: 60 }))
    const falling = poseOf(running({ height: 1, lift: -60 }))

    expect(rising.hind).toBeGreaterThan(0.5)
    expect(rising.hind).toBeGreaterThan(rising.front)
    expect(falling.front).toBeGreaterThan(0.5)
    expect(falling.hind).toBe(0)
  })

  it("keeps the legs of a jumping rabbit within their reach at any speed", () => {
    for (const lift of [-500, 500]) {
      const pose = poseOf(running({ height: 1, lift }))

      expect(Math.max(pose.front, pose.hind)).toBeLessThanOrEqual(1)
      expect(Math.min(pose.front, pose.hind)).toBeGreaterThanOrEqual(0)
    }
  })

  it("rears a crashed rabbit back with its front legs out", () => {
    const crashed = stepRabbitRun(running({ obstacles: [{ id: 1, kind: "turtle", x: RABBIT_X }] }), 16, () => 0.999)

    expect(poseOf(crashed).turn).toBeLessThan(0)
    expect(poseOf(crashed).front).toBe(1)
  })

  it("pushes off the hind feet, flies, lands on the front paws, then on the hind feet, in each stride", () => {
    const order = strides(1).map(standsOn).filter((foot, step, feet) => foot !== feet[step - 1])

    expect(order).toEqual(["hind", "air", "front", "hind"])
  })

  it("carries the rabbit on its front paws for a good part of each stride", () => {
    const onFrontPaws = strides(1).filter((pose) => standsOn(pose) === "front")

    expect(onFrontPaws.length).toBeGreaterThan(STEPS / 5)
  })

  it("repeats the stride without a jolt where one stride ends and the next begins", () => {
    const poses = strides(3)

    for (const part of ["turn", "air", "front", "hind", "ear", "tail", "stretch"] as const) {
      const range = Math.max(...poses.map((pose) => pose[part])) - Math.min(...poses.map((pose) => pose[part]))
      const steps = poses.slice(1).map((pose, step) => Math.abs(pose[part] - poses[step][part]))

      expect(Math.max(...steps)).toBeLessThan(range / 10)
      expect(poses[STEPS + 7][part]).toBeCloseTo(poses[7][part], 6)
    }
  })

  it("keeps enough frames to see each bound at top speed", () => {
    let game = running({ distance: 80_000 })
    let strides = 0
    for (let frame = 0; frame < 60; frame += 1) {
      const next = stepRabbitRun(game, 1000 / 60, () => 0)
      if (next.stride < game.stride) strides += 1
      game = next
    }
    expect(strides).toBeGreaterThanOrEqual(2)
    expect(strides).toBeLessThanOrEqual(4)
  })

  it("takes off from the current pose and lands on the front paws from any point in a stride", () => {
    for (let step = 0; step < STEPS; step += 1) {
      const ground = running({ stride: step / STEPS })
      let game = jumpRabbitRun(ground)
      const launch = stepRabbitRun(game, 1, () => 0)
      expect(poseOf(launch).turn).toBeCloseTo(poseOf(ground).turn, 0)
      for (let frame = 0; frame < 60; frame += 1) {
        game = stepRabbitRun(game, 16, () => 0)
        if (game.height === 0) break
      }
      expect(game.height).toBe(0)
      expect(standsOn(poseOf(game))).toBe("front")
    }
  })

  it("lifts the nose for the push and drops it onto the front paws", () => {
    const poses = strides(1)
    const pushing = poses.filter((pose) => standsOn(pose) === "hind" && pose.hind > 0.5)
    const onFrontPaws = poses.filter((pose) => standsOn(pose) === "front")

    expect(pushing.length).toBeGreaterThan(0)
    expect(Math.max(...pushing.map((pose) => pose.turn))).toBeLessThan(0)
    expect(Math.min(...onFrontPaws.map((pose) => pose.turn))).toBeGreaterThan(0)
  })

  it("tucks the hind feet up while the front paws carry the rabbit", () => {
    const onFrontPaws = strides(1).filter((pose) => standsOn(pose) === "front")

    expect(Math.max(...onFrontPaws.map((pose) => pose.hind))).toBeLessThan(0.1)
    expect(Math.min(...onFrontPaws.map((pose) => pose.hind))).toBeLessThan(-0.3)
  })
})
