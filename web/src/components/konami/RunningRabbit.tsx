/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { RabbitPose } from "./rabbit-pose"
import { VIEW_SIZE, rabbitShape } from "./rabbit-shape"

interface RunningRabbitProps {
  pose: RabbitPose
}

export function RunningRabbit({ pose }: RunningRabbitProps) {
  const shape = rabbitShape(pose)

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox={`0 0 ${VIEW_SIZE} ${VIEW_SIZE}`}
      className="block h-full w-full origin-bottom overflow-visible"
      style={{ transform: `translateY(${-(shape.lift + pose.air)}%) rotate(${pose.turn}deg) scale(${pose.stretch}, ${2 - pose.stretch})` }}
    >
      <path className="fill-primary/20 stroke-primary" strokeLinejoin="round" strokeWidth="30" d={shape.outline} />
      <path
        className="stroke-primary/80"
        strokeLinecap="round"
        strokeWidth="84"
        d="M59.736 258.506h81.696M134.328 137.738h131.424"
      />
      <circle className="fill-primary" cx="875.512" cy="305.866" r="45.584" />
    </svg>
  )
}
