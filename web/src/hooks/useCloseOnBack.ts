/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useEffectEvent, useLayoutEffect, useState } from "react"

const panels: Array<() => void> = []
let watcher: CloseWatcher | undefined

function watchTopPanel() {
  if (watcher || !panels.length) return
  watcher = new CloseWatcher()
  watcher.onclose = () => {
    watcher = undefined
    panels.at(-1)?.()
    watchTopPanel()
  }
}

function useCloseOnBack(open: boolean, requestClose: () => void) {
  const close = useEffectEvent(requestClose)

  useLayoutEffect(() => {
    if (!open || typeof CloseWatcher === "undefined") return
    const panel = () => close()
    panels.push(panel)
    watchTopPanel()
    return () => {
      panels.splice(panels.indexOf(panel), 1)
      if (!panels.length) {
        watcher?.destroy()
        watcher = undefined
      }
    }
  }, [open])
}

type PanelProps = {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
}

export function usePanelOpen({ open: controlled, defaultOpen = false, onOpenChange }: PanelProps, blockBack = false) {
  const [uncontrolled, setUncontrolled] = useState(defaultOpen)
  const open = controlled ?? uncontrolled
  function changeOpen(next: boolean) {
    if (controlled === undefined) setUncontrolled(next)
    onOpenChange?.(next)
  }

  useCloseOnBack(open, () => {
    if (!blockBack) changeOpen(false)
  })
  return { open, onOpenChange: changeOpen }
}
