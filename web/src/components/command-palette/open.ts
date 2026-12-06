/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ComponentType, RefObject } from "react"

const OPEN_EVENT = "qui-open-command-palette"
const PALETTE_NAMESPACES = ["settings", "crossseed", "rss", "search", "automations", "instances", "torrents", "transfers"] as const

export type PaletteContentProps = {
  close: () => void
  startText?: string
  openerRef?: RefObject<HTMLElement | null>
}

export type PaletteContentComponent = ComponentType<PaletteContentProps>

let loadedContent: PaletteContentComponent | null = null
let contentPromise: Promise<PaletteContentComponent> | null = null

export function getLoadedCommandPaletteContent(): PaletteContentComponent | null {
  return loadedContent
}

export function setLoadedCommandPaletteContent(component: PaletteContentComponent): void {
  loadedContent = component
}

export function preloadCommandPalette(): Promise<PaletteContentComponent> {
  if (loadedContent) return Promise.resolve(loadedContent)
  if (!contentPromise) {
    void import("@/i18n").then(({ ensureNamespaces }) => ensureNamespaces(PALETTE_NAMESPACES)).catch(() => undefined)
    contentPromise = import("./CommandPaletteContent")
      .then((m) => {
        loadedContent = m.CommandPaletteContent
        return m.CommandPaletteContent
      })
      .catch((error) => {
        contentPromise = null
        throw error
      })
  }
  return contentPromise
}

export function openCommandPalette(text = "") {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: text }))
}

export function onOpenCommandPalette(listener: (text: string) => void) {
  const onOpen = (event: Event) => listener((event as CustomEvent<string>).detail)
  window.addEventListener(OPEN_EVENT, onOpen)
  return () => window.removeEventListener(OPEN_EVENT, onOpen)
}
