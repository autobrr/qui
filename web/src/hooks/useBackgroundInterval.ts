/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { startBackgroundTimer } from "@/lib/background-timer"
import { useEffect, useEffectEvent } from "react"

export function useBackgroundInterval(onTick: () => void, intervalMs: number | false): void {
  const tick = useEffectEvent(onTick)

  useEffect(() => {
    if (intervalMs === false) return
    return startBackgroundTimer(() => tick(), intervalMs)
  }, [intervalMs])
}
