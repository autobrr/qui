/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useLayoutRoute } from "@/contexts/LayoutRouteContext"
import { useLayoutEffect } from "react"

export function useInstanceLayout(instanceId: number | null, showInstanceControls: boolean) {
  const { setLayoutRouteState, resetLayoutRouteState } = useLayoutRoute()
  useLayoutEffect(() => {
    if (instanceId === null) return
    setLayoutRouteState({ instanceId, showInstanceControls })
    return () => resetLayoutRouteState()
  }, [instanceId, showInstanceControls, setLayoutRouteState, resetLayoutRouteState])
}
