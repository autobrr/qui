/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncStreamManager } from "@/contexts/SyncStreamContext"
import type { ActivityEvent } from "@/types"
import { useEffect, useEffectEvent } from "react"

export function useActivityListener(listener: (event: ActivityEvent) => void): void {
  const { subscribeActivity } = useSyncStreamManager()
  const onEvent = useEffectEvent(listener)

  useEffect(() => {
    return subscribeActivity(event => onEvent(event))
  }, [subscribeActivity])
}
