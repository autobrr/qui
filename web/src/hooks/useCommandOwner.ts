/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { CommandOwner } from "@/lib/shortcuts/commands"
import { registerCommandOwner, type OwnerHandlers } from "@/lib/shortcuts/listener"
import { useEffect, useEffectEvent } from "react"

export function useCommandOwner<O extends CommandOwner>(
  owner: O,
  handlers: OwnerHandlers<O>,
  active = true
): void {
  const getHandlers = useEffectEvent(() => handlers)

  useEffect(() => {
    if (!active) return
    return registerCommandOwner(owner, getHandlers)
  }, [owner, active])
}
