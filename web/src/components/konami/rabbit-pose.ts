/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { JUMP_LIFT, LANDING_PHASE, type RabbitRun } from "./rabbit-run"

export interface RabbitPose {
  turn: number
  stretch: number
  air: number
  front: number
  hind: number
  ear: number
  tail: number
}

const STANDING = { turn: 0, stretch: 1, air: 0, front: 0, hind: 0, ear: 0, tail: 0 }
const KNOCKED_BACK = { ...STANDING, turn: -25, front: 1, ear: 1 }

const STRIDE = {
  hind: [0, .24, .58, .86, 1, .9, .49, -.08, -.4, -.48, -.35, -.15],
  front: [.12, 0, .02, .25, .65, .96, 1, .82, .67, .54, .38, .22],
  turn: [0, -4, -9, -10, -6, -1, 5, 11, 12, 9, 6, 3],
  stretch: [.95, .96, 1, 1.06, 1.1, 1.12, 1.09, 1.05, 1.02, .99, .95, .93],
  ear: [.77, .44, .1, -.14, -.25, -.17, 0, .37, .82, 1, .86, .8],
  tail: [-.64, -.75, -.4, 0, .42, .84, 1, .91, .49, -.15, -.5, -.57],
} satisfies Record<Exclude<keyof RabbitPose, "air">, number[]>

function strideValue(keys: number[], phase: number): number {
  const frame = phase * keys.length
  const index = Math.floor(frame)
  const t = frame - index
  const a = keys[(index + keys.length - 1) % keys.length]
  const b = keys[index]
  const c = keys[(index + 1) % keys.length]
  const d = keys[(index + 2) % keys.length]
  const start = (c - a) / 2
  const end = (d - b) / 2
  return b + (c - b) * t * t * (3 - 2 * t) + t * (1 - t) * (start * (1 - t) - end * t)
}

function stridePose(phase: number): RabbitPose {
  const takeoff = 0.23
  const flight = Math.max(0, Math.min(1, (phase - takeoff) / (LANDING_PHASE - takeoff)))
  return {
    turn: strideValue(STRIDE.turn, phase),
    stretch: strideValue(STRIDE.stretch, phase),
    air: 14 * 4 * flight * (1 - flight),
    front: strideValue(STRIDE.front, phase),
    hind: strideValue(STRIDE.hind, phase),
    ear: strideValue(STRIDE.ear, phase),
    tail: strideValue(STRIDE.tail, phase),
  }
}

export function poseOf(game: RabbitRun): RabbitPose {
  if (game.phase === "ready") return STANDING
  if (game.phase === "over") return KNOCKED_BACK
  if (game.height === 0) return stridePose(game.stride)

  const rise = Math.max(-1, Math.min(1, game.lift / JUMP_LIFT))
  const peak = 1 - rise * rise
  const jump = {
    turn: -rise * 14,
    stretch: 1.04 + .08 * peak,
    air: 0,
    front: .75 * peak + .8 * Math.max(0, -rise) ** 2,
    hind: Math.max(0, rise) ** .65,
    ear: .2 - .33 * rise - .39 * peak,
    tail: .8 * peak - .73 * rise,
  }
  if (rise <= .8) return jump

  const launch = stridePose(game.stride)
  const weight = (rise - .8) * 5
  for (const key of ["turn", "stretch", "air", "front", "hind", "ear", "tail"] as const) {
    jump[key] += (launch[key] - jump[key]) * weight
  }
  return jump
}
