/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useRef } from "react"

export function useHandoff(onOpenChange: (open: boolean) => void) {
  const next = useRef<(() => void) | null>(null)
  return {
    handOff: (open: () => void) => {
      next.current = open
      onOpenChange(false)
    },
    onCloseAutoFocus: (event: Event) => {
      const open = next.current
      if (!open) return
      next.current = null
      event.preventDefault()
      open()
    },
    cancel: () => {
      next.current = null
    },
  }
}
