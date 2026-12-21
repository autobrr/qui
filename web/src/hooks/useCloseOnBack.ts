/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { createContext, useContext, useEffectEvent, useLayoutEffect, useState } from "react"

type NestedLayerTracker = {
  add: () => () => void
  hasOpenChild: (event: Event) => boolean
}

const NestedLayerContext = createContext<NestedLayerTracker | null>(null)

function createNestedLayerTracker(): NestedLayerTracker {
  let openChildren = 0
  const blockedEvents = new WeakSet<Event>()
  const recordPointerDown = (event: Event) => {
    if (openChildren > 0) blockedEvents.add(event)
  }

  return {
    add() {
      if (openChildren === 0 && typeof document !== "undefined") {
        document.addEventListener("pointerdown", recordPointerDown, true)
      }
      openChildren += 1
      let active = true
      return () => {
        if (!active) return
        active = false
        openChildren = Math.max(0, openChildren - 1)
        if (openChildren === 0 && typeof document !== "undefined") {
          document.removeEventListener("pointerdown", recordPointerDown, true)
        }
      }
    },
    hasOpenChild(event: Event) {
      return openChildren > 0 || blockedEvents.has(event)
    },
  }
}

export const NestedLayerProvider = NestedLayerContext.Provider

export function useNestedLayerHost() {
  const [tracker] = useState(createNestedLayerTracker)
  return tracker
}

export function useNestedLayer() {
  return useContext(NestedLayerContext)
}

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

function usePanelLayer(open: boolean, requestClose: () => void, parentLayer: NestedLayerTracker | null) {
  const close = useEffectEvent(requestClose)

  useLayoutEffect(() => {
    if (!open) return
    const removeChild = parentLayer?.add()
    let panel: (() => void) | undefined
    if (typeof CloseWatcher !== "undefined") {
      panel = () => close()
      panels.push(panel)
      watchTopPanel()
    }
    return () => {
      removeChild?.()
      if (!panel) return
      panels.splice(panels.indexOf(panel), 1)
      if (!panels.length) {
        watcher?.destroy()
        watcher = undefined
      }
    }
  }, [open, parentLayer])
}

type PanelProps = {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
}

export function usePanelOpen({ open: controlled, defaultOpen = false, onOpenChange }: PanelProps, blockBack = false) {
  const [uncontrolled, setUncontrolled] = useState(defaultOpen)
  const open = controlled ?? uncontrolled
  const parentLayer = useContext(NestedLayerContext)
  function changeOpen(next: boolean) {
    if (controlled === undefined) setUncontrolled(next)
    onOpenChange?.(next)
  }

  usePanelLayer(open, () => {
    if (!blockBack) changeOpen(false)
  }, parentLayer)
  return { open, onOpenChange: changeOpen }
}
