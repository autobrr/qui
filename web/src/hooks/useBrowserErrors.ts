/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useEffect } from "react"

import { captureBrowserErrors } from "@/lib/browser-errors"
import { useClientSettingsLoaded } from "@/lib/client-settings"
import { useIncognitoMode } from "@/lib/incognito"

export function useBrowserErrors(available: boolean, onStop: () => void) {
  const loaded = useClientSettingsLoaded()
  const [incognito] = useIncognitoMode()
  useEffect(() => {
    if (!available || !loaded || incognito) return
    const stop = captureBrowserErrors()
    return () => {
      stop()
      onStop()
    }
  }, [available, loaded, incognito, onStop])
}
