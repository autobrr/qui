/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useEffect } from "react"
import type { ToastT } from "sonner"

import { pauseToasts, syncToasts } from "@/lib/toast-center"

export function useToastCenter(toasts: readonly ToastT[], held: boolean, incognito: boolean) {
  useEffect(() => {
    syncToasts(toasts, held, incognito)
    return pauseToasts
  }, [toasts, held, incognito])
}
