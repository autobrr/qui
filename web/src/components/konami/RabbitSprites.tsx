/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Snail, Turtle } from "lucide-react"
import type { ObstacleKind } from "./rabbit-run"

export function Carrot() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" shapeRendering="crispEdges" className="block size-full">
      <path fill="currentColor" d="M9 5V2h2v2h1V0h2v4h2v2h-4v1h-1V6zM1 15v-3h1V9h2V7h2V5h3v1h1v1h1v1h1v3H9v2H6v1H4v1z" />
      <path fill="var(--background)" d="M6 12h2v1H6zM9 9h3v1H9zM3 9h3v1H3z" />
    </svg>
  )
}

export function Critter({ kind }: { kind: ObstacleKind }) {
  if (kind === "snail") return <Snail className="size-full" />
  if (kind === "bat") {
    return (
      <svg viewBox="0 0 36 20" fill="currentColor" className="block w-full">
        <path data-rabbit="wings" d="M16 10Q11 1 0 1Q4 6 3 12Q8 10 10 16Q13 14 16 18ZM20 10Q25 1 36 1Q32 6 33 12Q28 10 26 16Q23 14 20 18Z" />
        <path d="M13 4L17 8H19L23 4V13Q23 17 18 20Q13 17 13 13Z" />
        <path fill="var(--background)" d="M15 10l2 1v2h-2zm6 0-2 1v2h2z" />
      </svg>
    )
  }
  return (
    <>
      {kind === "stack" && <Snail className="-mb-[15%] h-auto w-[77%]" />}
      <Turtle className="h-auto w-full" />
    </>
  )
}
