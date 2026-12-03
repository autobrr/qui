/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { JUMP_LIFT, type RabbitRun } from "./rabbit-run"

export interface RabbitPose {
  turn: number
  stretch: number
  air: number
  front: number
  hind: number
}

type StrideKeys = readonly (readonly [phase: number, value: number])[]

export const STRIDE_LENGTH = 22

const STANDING = { turn: 0, stretch: 1, air: 0, front: 0, hind: 0 }
const KNOCKED_BACK = { turn: -25, stretch: 1, air: 0, front: 1, hind: 0 }
const STRIDE = {
  hind: [[0, 0], [0.22, 0.75], [0.45, 0.45], [0.64, -0.45], [0.82, -0.3], [0.93, 0]],
  front: [[0, 0.12], [0.12, 0], [0.42, 1], [0.56, 0.74], [0.82, 0.5], [0.93, 0.25]],
  turn: [[0, 0], [0.22, -8], [0.42, 0], [0.6, 11], [0.82, 7]],
  air: [[0, 0], [0.22, 0], [0.38, 9], [0.57, 0]],
} satisfies Record<string, StrideKeys>

function strideValue(keys: StrideKeys, phase: number): number {
  const next = keys.findIndex(([at]) => at > phase)
  const [fromAt, from] = keys[(next === -1 ? keys.length : next) - 1]
  const [toAt, to] = next === -1 ? [1, keys[0][1]] : keys[next]
  const eased = (1 - Math.cos((Math.PI * (phase - fromAt)) / (toAt - fromAt))) / 2
  return from + (to - from) * eased
}

export function poseOf(game: RabbitRun): RabbitPose {
  if (game.phase === "ready") return STANDING
  if (game.phase === "over") return KNOCKED_BACK
  if (game.height > 0) {
    const rise = Math.max(-1, Math.min(1, game.lift / JUMP_LIFT))
    return { turn: -rise * 20, stretch: 1.06, air: 0, front: rise > 0 ? rise * 0.3 : -rise, hind: Math.max(0, rise) }
  }
  const phase = (game.distance / STRIDE_LENGTH) % 1
  return {
    turn: strideValue(STRIDE.turn, phase),
    stretch: 1,
    air: strideValue(STRIDE.air, phase),
    front: strideValue(STRIDE.front, phase),
    hind: strideValue(STRIDE.hind, phase),
  }
}
