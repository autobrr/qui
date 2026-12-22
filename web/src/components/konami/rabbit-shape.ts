/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export type Limb = "front" | "hind" | "ear" | "tail"

type Point = readonly [x: number, y: number, limb?: Limb, share?: number]
type Stroke = readonly [command: "M" | "L" | "C", ...points: Point[]]

export const VIEW_SIZE = 1024

const RESTING_SOLE = 964
const JOINT = {
  front: { x: 690, y: 560, swing: -78, stretch: 0.55 },
  hind: { x: 230, y: 760, swing: 110, stretch: 0.18 },
  ear: { x: 682, y: 222, swing: 22, stretch: 0 },
  tail: { x: 175, y: 480, swing: 27, stretch: 0 },
}

const OUTLINE: readonly Stroke[] = [
  ["M", [231, 298]],
  ["C", [294, 247], [534, 269], [646, 286]],
  ["C", [653, 261], [660, 247], [682, 222]],
  ["C", [636, 208, "ear", 0.3], [582, 206, "ear", 0.75], [438, 212, "ear", 1]],
  ["C", [369, 201, "ear", 1], [369, 72, "ear", 1], [438, 60, "ear", 1]],
  ["C", [755, 60, "ear", 0.25], [977, 208], [996, 298]],
  ["C", [1016, 387], [1006, 360], [996, 398]],
  ["C", [973, 455], [910, 502], [891, 508]],
  ["C", [873, 515], [790, 508], [790, 508]],
  ["C", [758, 652, "front", 0.5], [718, 714, "front", 1], [613, 788, "front", 1]],
  ["C", [553, 811, "front", 1], [515, 808, "front", 1], [505, 734, "front", 1]],
  ["L", [527, 696, "front", 1]],
  ["L", [559, 681, "front", 1]],
  ["C", [575, 653, "front", 0.9], [573, 638, "front", 0.55], [559, 613, "front", 0.3]],
  ["C", [536, 607, "front", 0.2], [524, 607], [505, 613]],
  ["C", [470, 682], [442, 707, "hind", 0.25], [375, 724, "hind", 0.55]],
  ["L", [375, 748, "hind", 1]],
  ["L", [468, 799, "hind", 1]],
  ["L", [544, 875, "hind", 1]],
  ["C", [546, 952, "hind", 1], [483, 966, "hind", 1], [451, 964, "hind", 1]],
  ["C", [361, 877, "hind", 1], [302, 838, "hind", 1], [169, 799, "hind", 0.55]],
  ["C", [142, 793, "hind", 0.25], [139, 784, "hind", 0.1], [146, 759, "hind", 0.1]],
  ["C", [204, 644], [186, 575], [169, 545]],
  ["C", [139, 575, "tail", 0.5], [69, 629, "tail", 1], [28, 545, "tail", 1]],
  ["C", [-18, 451, "tail", 1], [89, 431, "tail", 0.7], [146, 434]],
  ["C", [148, 410], [168, 348], [231, 298]],
]

export interface RabbitStance {
  front: number
  hind: number
  turn: number
  ear?: number
  tail?: number
  stretch?: number
}

export interface RabbitShape {
  outline: string
  lift: number
}

type Spot = readonly [x: number, y: number]

function radians(degrees: number): number {
  return (degrees * Math.PI) / 180
}

function place([x, y, limb, share = 0]: Point, stance: RabbitStance): Spot {
  if (!limb) return [x, y]
  const joint = JOINT[limb]
  const reach = stance[limb] ?? 0
  const angle = radians(joint.swing * share * reach)
  const length = 1 + joint.stretch * share * Math.max(0, reach)
  const kick = limb === "hind" ? 120 * Math.max(0, reach) * share : 0
  const fromJointX = (x - joint.x) * length
  const fromJointY = (y - joint.y) * length
  return [
    joint.x - kick + fromJointX * Math.cos(angle) - fromJointY * Math.sin(angle),
    joint.y + fromJointX * Math.sin(angle) + fromJointY * Math.cos(angle),
  ]
}

export function rabbitShape(stance: RabbitStance): RabbitShape {
  const tilt = radians(stance.turn)
  const stretch = stance.stretch ?? 1
  const strokes = OUTLINE.map(([command, ...points]) => ({ command, spots: points.map((point) => place(point, stance)) }))
  const lowest = Math.max(...strokes.map(({ spots }) => {
    const [x, y] = spots[spots.length - 1]
    return VIEW_SIZE + (x - VIEW_SIZE / 2) * stretch * Math.sin(tilt) + (y - VIEW_SIZE) * (2 - stretch) * Math.cos(tilt)
  }))
  return {
    outline: `${strokes.map(({ command, spots }) => command + spots.map(([x, y]) => `${Math.round(x)} ${Math.round(y)}`).join(" ")).join("")}z`,
    lift: ((lowest - RESTING_SOLE) / VIEW_SIZE) * 100,
  }
}
