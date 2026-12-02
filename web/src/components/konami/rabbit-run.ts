/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export const FIELD_WIDTH = 100
export const FIELD_HEIGHT = 40
export const RABBIT_X = 12
export const RABBIT_SIZE = 8
export const OBSTACLE_SIZE = { turtle: 6.5, snail: 5 }
export const RESTART_MS = 600

export const JUMP_LIFT = 70
const GRAVITY = 220
const START_SPEED = 42
const TOP_SPEED = 90
const SPEED_GAIN = 0.02
const FIRST_OBSTACLE = 70
const SHORTEST_GAP_SECONDS = 0.9
const GAP_SPREAD_SECONDS = 0.9
const HIT_MARGIN = 1
const DISTANCE_PER_POINT = 10
export type ObstacleKind = keyof typeof OBSTACLE_SIZE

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
  obstacles: Obstacle[]
  spawned: number
  best: number
  restMs: number
}

export function newRabbitRun(best = 0): RabbitRun {
  return { phase: "ready", height: 0, lift: 0, distance: 0, nextObstacle: FIRST_OBSTACLE, obstacles: [], spawned: 0, best, restMs: 0 }
}

export function scoreOf(game: RabbitRun): number {
  return Math.floor(game.distance / DISTANCE_PER_POINT)
}

export function speedAt(distance: number): number {
  return Math.min(TOP_SPEED, START_SPEED + distance * SPEED_GAIN)
}

export function jumpRabbitRun(game: RabbitRun): RabbitRun {
  if (game.phase === "running") {
    return game.height > 0 ? game : { ...game, lift: JUMP_LIFT }
  }
  if (game.phase === "over" && game.restMs < RESTART_MS) return game
  return { ...newRabbitRun(game.best), phase: "running", lift: JUMP_LIFT }
}

function hits(height: number, obstacle: Obstacle): boolean {
  const size = OBSTACLE_SIZE[obstacle.kind]
  const overlaps = obstacle.x + HIT_MARGIN < RABBIT_X + RABBIT_SIZE - HIT_MARGIN && obstacle.x + size - HIT_MARGIN > RABBIT_X + HIT_MARGIN
  return overlaps && height < size - 2 * HIT_MARGIN
}

export function stepRabbitRun(game: RabbitRun, ms: number, random: () => number): RabbitRun {
  if (game.phase === "ready") return game
  if (game.phase === "over") {
    return game.restMs >= RESTART_MS ? game : { ...game, restMs: game.restMs + ms }
  }

  const seconds = ms / 1000
  const speed = speedAt(game.distance)
  const travelled = speed * seconds
  const risen = game.height + game.lift * seconds
  const height = Math.max(0, risen)
  const lift = risen > 0 ? game.lift - GRAVITY * seconds : 0
  const distance = game.distance + travelled
  const obstacles = game.obstacles
    .map((obstacle) => ({ ...obstacle, x: obstacle.x - travelled }))
    .filter((obstacle) => obstacle.x + OBSTACLE_SIZE[obstacle.kind] > 0)

  let nextObstacle = game.nextObstacle - travelled
  let spawned = game.spawned
  if (nextObstacle <= 0) {
    spawned += 1
    obstacles.push({ id: spawned, kind: random() < 0.5 ? "turtle" : "snail", x: FIELD_WIDTH + nextObstacle })
    nextObstacle = speed * (SHORTEST_GAP_SECONDS + random() * GAP_SPREAD_SECONDS)
  }

  const moved = { ...game, height, lift, distance, nextObstacle, obstacles, spawned }
  if (!obstacles.some((obstacle) => hits(height, obstacle))) return moved
  return { ...moved, phase: "over", lift: 0, best: Math.max(game.best, scoreOf(moved)), restMs: 0 }
}
