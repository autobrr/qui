/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Dialog } from "@/components/ui/dialog"
import { onBootDeferred } from "@/lib/boot-defer"
import { hasOnlyMod, latinKeyOf } from "@/lib/keyboard"
import { useEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import {
  getLoadedCommandPaletteContent,
  onOpenCommandPalette,
  preloadCommandPalette,
  setLoadedCommandPaletteContent,
  type PaletteContentComponent
} from "./open"

if (import.meta.env.MODE === "test") {
  setLoadedCommandPaletteContent((await import("./CommandPaletteContent")).CommandPaletteContent)
}

export const OTHER_DIALOG = "[data-slot$=\"dialog-content\"]:not([data-command-palette]), [data-slot=\"sheet-content\"], [data-vaul-drawer]"

export function CommandPalette() {
  const [startText, setStartText] = useState<string | null>(null)
  const [Content, setContent] = useState<PaletteContentComponent | null>(() => getLoadedCommandPaletteContent())
  const openerRef = useRef<HTMLElement | null>(null)
  const startTextRef = useRef<string | null>(null)
  startTextRef.current = startText

  useEffect(() => {
    if (getLoadedCommandPaletteContent()) return
    return onBootDeferred(() => {
      void preloadCommandPalette()
        .then((component) => setContent(() => component))
        .catch(() => undefined)
    })
  }, [])

  useEffect(() => {
    const openWith = (text: string) => {
      const active = document.activeElement
      openerRef.current = active instanceof HTMLElement ? active : null
      const loaded = getLoadedCommandPaletteContent()
      if (loaded) {
        flushSync(() => {
          setContent(() => loaded)
          setStartText(text)
        })
        const input = document.querySelector<HTMLInputElement>("[data-command-palette] input")
        if (input) {
          input.focus()
          if (text) input.select()
        }
        return
      }
      setStartText(text)
      void preloadCommandPalette()
        .then((component) => {
          setContent(() => component)
        })
        .catch(() => {
          setStartText(null)
        })
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (!hasOnlyMod(event) || latinKeyOf(event) !== "k") return
      event.preventDefault()
      if (document.querySelector(OTHER_DIALOG)) return
      if (startTextRef.current === null) openWith("")
      else setStartText(null)
    }

    window.addEventListener("keydown", onKeyDown)
    const unsubscribe = onOpenCommandPalette(openWith)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      unsubscribe()
    }
  }, [])

  const close = () => setStartText(null)
  return (
    <Dialog open={startText !== null} onOpenChange={(open) => { if (!open) close() }}>
      {startText !== null && Content && (
        <Content startText={startText} close={close} openerRef={openerRef} />
      )}
    </Dialog>
  )
}
