/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export const FIELD_WIDTH = 100
export const FIELD_HEIGHT = 40
export const RABBIT_X = 12
export const RABBIT_SIZE = 8
export const OBSTACLE = {
  turtle: { width: 6.5, height: 6.5 },
  snail: { width: 5, height: 5 },
  stack: { width: 6.5, height: 10.5 },
}
export const RESTART_MS = 600

export const JUMP_LIFT = 70
const GRAVITY = 220
const START_SPEED = 42
const WARM_UP_GAIN = 0.02
const WARM_UP_DISTANCE = 2400
const LATE_GAIN = 0.005
const TOP_SPEED = 360
const FIRST_OBSTACLE = 70
const SHORTEST_GAP_SECONDS = { first: 0.9, last: 0.75 }
const GAP_SPREAD_SECONDS = { first: 0.9, last: 0.55 }
const TIGHTEST_GAPS_FROM = 20_000
const STACKS_FROM = 10_000
const STACK_SHARE = 0.3
const STACK_ROOM_SECONDS = 0.9
const HIT_MARGIN = 1
const DISTANCE_PER_POINT = 10
const LONGEST_STEP_MS = 20

export type ObstacleKind = keyof typeof OBSTACLE

export interface Obstacle {
  id: number
  kind: ObstacleKind
  x: number
}

export interface RabbitRun {
  phase: "ready" | "running" | "over"
  height: number
  lift: number
  distance: number
  nextObstacle: number
  nextKind: ObstacleKind
  obstacles: Obstacle[]
  spawned: number
  best: number
  restMs: number
}

export function newRabbitRun(best = 0): RabbitRun {
  return { phase: "ready", height: 0, lift: 0, distance: 0, nextObstacle: FIRST_OBSTACLE, nextKind: "snail", obstacles: [], spawned: 0, best, restMs: 0 }
}

export function scoreOf(game: RabbitRun): number {
  return Math.floor(game.distance / DISTANCE_PER_POINT)
}

export function speedAt(distance: number): number {
  const warmUp = Math.min(distance, WARM_UP_DISTANCE)
  return Math.min(TOP_SPEED, START_SPEED + warmUp * WARM_UP_GAIN + (distance - warmUp) * LATE_GAIN)
}

export function jumpRabbitRun(game: RabbitRun): RabbitRun {
  if (game.phase === "running") {
    return game.height > 0 ? game : { ...game, lift: JUMP_LIFT }
  }
  if (game.phase === "over" && game.restMs < RESTART_MS) return game
  return { ...newRabbitRun(game.best), phase: "running", lift: JUMP_LIFT }
}

function hits(height: number, obstacle: Obstacle): boolean {
  const size = OBSTACLE[obstacle.kind]
  const overlaps = obstacle.x + HIT_MARGIN < RABBIT_X + RABBIT_SIZE - HIT_MARGIN && obstacle.x + size.width - HIT_MARGIN > RABBIT_X + HIT_MARGIN
  return overlaps && height < size.height - 2 * HIT_MARGIN
}

function pickKind(distance: number, random: () => number): ObstacleKind {
  if (distance >= STACKS_FROM && random() < STACK_SHARE) return "stack"
  return random() < 0.5 ? "turtle" : "snail"
}

function squeezed({ first, last }: { first: number; last: number }, distance: number): number {
  return first + (last - first) * Math.min(1, distance / TIGHTEST_GAPS_FROM)
}

function gapSeconds(distance: number, kinds: ObstacleKind[], random: () => number): number {
  const gap = squeezed(SHORTEST_GAP_SECONDS, distance) + random() * squeezed(GAP_SPREAD_SECONDS, distance)
  return kinds.includes("stack") ? Math.max(gap, STACK_ROOM_SECONDS) : gap
}

export function stepRabbitRun(game: RabbitRun, ms: number, random: () => number): RabbitRun {
  if (game.phase === "ready") return game
  if (game.phase === "over") {
    return game.restMs >= RESTART_MS ? game : { ...game, restMs: game.restMs + ms }
  }

  const steps = Math.ceil(ms / LONGEST_STEP_MS)
  let next = game
  for (let step = 0; step < steps && next.phase === "running"; step += 1) next = runFor(next, ms / steps, random)
  return next
}

function runFor(game: RabbitRun, ms: number, random: () => number): RabbitRun {
  const seconds = ms / 1000
  const speed = speedAt(game.distance)
  const travelled = speed * seconds
  const risen = game.height + game.lift * seconds
  const height = Math.max(0, risen)
  const lift = risen > 0 ? game.lift - GRAVITY * seconds : 0
  const distance = game.distance + travelled
  const obstacles = game.obstacles
    .map((obstacle) => ({ ...obstacle, x: obstacle.x - travelled }))
    .filter((obstacle) => obstacle.x + OBSTACLE[obstacle.kind].width > 0)

  let nextObstacle = game.nextObstacle - travelled
  let nextKind = game.nextKind
  let spawned = game.spawned
  if (nextObstacle <= 0) {
    spawned += 1
    obstacles.push({ id: spawned, kind: game.nextKind, x: FIELD_WIDTH + nextObstacle })
    nextKind = pickKind(distance, random)
    nextObstacle = speed * gapSeconds(distance, [game.nextKind, nextKind], random)
  }

  const moved = { ...game, height, lift, distance, nextObstacle, nextKind, obstacles, spawned }
  if (!obstacles.some((obstacle) => hits(height, obstacle))) return moved
  return { ...moved, phase: "over", lift: 0, best: Math.max(game.best, scoreOf(moved)), restMs: 0 }
}
