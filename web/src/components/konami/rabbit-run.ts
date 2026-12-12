/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export const FIELD_WIDTH = 100
export const FIELD_HEIGHT = 40
export const RABBIT_X = 12
export const RABBIT_SIZE = 8
export const OBSTACLE = {
  turtle: { width: 6.5, height: 6.5, bottom: 0 },
  snail: { width: 5, height: 5, bottom: 0 },
  stack: { width: 6.5, height: 10.5, bottom: 0 },
  bat: { width: 9, height: 5, bottom: 10 },
}
export const RESTART_MS = 600

export const JUMP_LIFT = 70
const GRAVITY = 220
const START_SPEED = 42
const STRIDE_LENGTH = 22
const MAX_STRIDES_PER_SECOND = 3.25
export const LANDING_PHASE = 0.6
const WARM_UP_GAIN = 0.065
const WARM_UP_DISTANCE = 1000
const LATE_GAIN = 0.02
const TOP_SPEED = 216
export const FIRST_OBSTACLE_X = 76
export const CARROT_HEIGHT = 18.8
export const SHIELD_COST = 3
const JUMP_BUFFER_MS = 90
const SHORTEST_GAP_SECONDS = { first: 0.95, last: 0.72 }
const GAP_SPREAD_SECONDS = { first: 0.65, last: 0.42 }
const TIGHTEST_GAPS_FROM = 1800
const FIRST_BAT = 5
const BAT_SHARE = 0.2
const FIRST_STACK = 8
const STACK_SHARE = 0.3
const STACK_ROOM_SECONDS = 0.79
const HIT_MARGIN = 1
const DISTANCE_PER_POINT = 10
const LONGEST_STEP_MS = 20

export type ObstacleKind = keyof typeof OBSTACLE

export interface Obstacle {
  id: number
  kind: ObstacleKind
  x: number
  collected?: boolean
}

export interface RabbitRun {
  phase: "ready" | "running" | "paused" | "over"
  height: number
  lift: number
  distance: number
  stride: number
  nextObstacle: number
  nextKind: ObstacleKind
  obstacles: Obstacle[]
  spawned: number
  best: number
  restMs: number
  carrots: number
  bufferedMs: number
}

export function newRabbitRun(best = 0): RabbitRun {
  return {
    phase: "ready",
    height: 0,
    lift: 0,
    distance: 0,
    stride: 0,
    nextObstacle: FIRST_OBSTACLE_X - FIELD_WIDTH,
    nextKind: "snail",
    obstacles: [],
    spawned: 0,
    best,
    restMs: 0,
    carrots: 0,
    bufferedMs: 0,
  }
}

export function scoreOf(game: RabbitRun): number {
  return Math.floor(game.distance / DISTANCE_PER_POINT)
}

export function speedAt(distance: number): number {
  const warmUp = Math.min(distance, WARM_UP_DISTANCE)
  return Math.min(TOP_SPEED, START_SPEED + warmUp * WARM_UP_GAIN + (distance - warmUp) * LATE_GAIN)
}

export function jumpRabbitRun(game: RabbitRun): RabbitRun {
  if (game.phase === "paused") return { ...game, phase: "running" }
  if (game.phase === "running") {
    if (game.height === 0) return { ...game, lift: JUMP_LIFT }
    return game.lift < 0 ? { ...game, bufferedMs: JUMP_BUFFER_MS } : game
  }
  if (game.phase === "over" && game.restMs < RESTART_MS) return game
  return { ...newRabbitRun(game.best), phase: "running", lift: JUMP_LIFT }
}

function hits(height: number, obstacle: Obstacle): boolean {
  const size = OBSTACLE[obstacle.kind]
  const overlaps = obstacle.x + HIT_MARGIN < RABBIT_X + RABBIT_SIZE - HIT_MARGIN && obstacle.x + size.width - HIT_MARGIN > RABBIT_X + HIT_MARGIN
  return overlaps && height < size.bottom + size.height - 2 * HIT_MARGIN && height + RABBIT_SIZE > size.bottom + 2 * HIT_MARGIN
}

export function hasCarrot(obstacle: Obstacle, carrots: number): boolean {
  return (obstacle.kind === "snail" || obstacle.kind === "turtle") && !obstacle.collected && carrots < SHIELD_COST
}

function pickKind(id: number, previous: ObstacleKind, roll: number): ObstacleKind {
  if (id === FIRST_BAT) return "bat"
  if (id === FIRST_STACK) return "stack"
  if (id > FIRST_STACK) {
    if (previous !== "bat" && roll >= 1 - BAT_SHARE) return "bat"
    if (roll < STACK_SHARE) return "stack"
  }
  return roll < 0.5 ? "turtle" : "snail"
}

function squeezed({ first, last }: { first: number; last: number }, distance: number): number {
  return first + (last - first) * Math.min(1, distance / TIGHTEST_GAPS_FROM)
}

function gapSeconds(distance: number, kinds: ObstacleKind[], random: () => number): number {
  const gap = squeezed(SHORTEST_GAP_SECONDS, distance) + random() * squeezed(GAP_SPREAD_SECONDS, distance)
  return kinds.includes("stack") ? Math.max(gap, STACK_ROOM_SECONDS) : gap
}

export function stepRabbitRun(game: RabbitRun, ms: number, random: () => number): RabbitRun {
  if (game.phase === "ready" || game.phase === "paused") return game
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
  const risen = game.height + (game.lift - GRAVITY * seconds / 2) * seconds
  const height = Math.max(0, risen)
  const rebound = height === 0 && game.bufferedMs > 0
  const lift = rebound ? JUMP_LIFT : height > 0 ? game.lift - GRAVITY * seconds : 0
  const bufferedMs = rebound ? 0 : Math.max(0, game.bufferedMs - ms)
  const distance = game.distance + travelled
  const cadence = Math.min(speed / STRIDE_LENGTH, MAX_STRIDES_PER_SECOND)
  const stride = height > 0 ? game.stride : game.height > 0 ? LANDING_PHASE : (game.stride + seconds * cadence) % 1
  const obstacles = game.obstacles
    .map((obstacle) => ({ ...obstacle, x: obstacle.x - travelled }))
    .filter((obstacle) => obstacle.x + OBSTACLE[obstacle.kind].width > 0)

  let nextObstacle = game.nextObstacle - travelled
  let nextKind = game.nextKind
  let spawned = game.spawned
  if (nextObstacle <= 0) {
    spawned += 1
    obstacles.push({ id: spawned, kind: game.nextKind, x: FIELD_WIDTH + nextObstacle })
    nextKind = pickKind(spawned + 1, game.nextKind, random())
    nextObstacle = speed * gapSeconds(distance, [game.nextKind, nextKind], random)
  }

  const moved = { ...game, height, lift, bufferedMs, distance, stride, nextObstacle, nextKind, obstacles, spawned }
  for (const obstacle of obstacles) {
    const center = obstacle.x + OBSTACLE[obstacle.kind].width / 2
    const inReach = Math.abs(center - (RABBIT_X + RABBIT_SIZE / 2)) <= RABBIT_SIZE / 2
    if (inReach && height + RABBIT_SIZE >= CARROT_HEIGHT && hasCarrot(obstacle, moved.carrots)) {
      obstacle.collected = true
      moved.carrots += 1
    }
  }

  const collision = obstacles.find(obstacle => hits(height, obstacle))
  if (!collision) return moved
  if (moved.carrots === SHIELD_COST) {
    return { ...moved, carrots: 0, obstacles: obstacles.filter(obstacle => obstacle !== collision) }
  }
  return { ...moved, phase: "over", lift: 0, best: Math.max(game.best, scoreOf(moved)), restMs: 0 }
}
