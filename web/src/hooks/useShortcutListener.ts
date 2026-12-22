/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { attachShortcutListener } from "@/lib/shortcuts/listener"
import { useEffect, useEffectEvent } from "react"

export function useShortcutListener(onTorrentList: boolean): void {
  const getOnTorrentList = useEffectEvent(() => onTorrentList)

  useEffect(() => {
    return attachShortcutListener({ getOnTorrentList })
  }, [])
}
