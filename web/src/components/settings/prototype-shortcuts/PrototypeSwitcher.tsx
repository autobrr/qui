/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ChevronLeft, ChevronRight } from "lucide-react"
import { useEffect } from "react"

export interface PrototypeVariantOption<K extends string> {
  readonly key: K
  readonly label: string
}

interface PrototypeSwitcherProps<K extends string> {
  readonly variants: readonly PrototypeVariantOption<K>[]
  readonly current: K
  readonly onChange: (next: K) => void
  readonly disabledKeyboard?: boolean
}

function isEditableFocus(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true
  return target.isContentEditable
}

export function PrototypeSwitcher<K extends string>({
  variants,
  current,
  onChange,
  disabledKeyboard = false,
}: PrototypeSwitcherProps<K>) {
  const index = Math.max(0, variants.findIndex((item) => item.key === current))
  const active = variants[index] ?? variants[0]

  const step = (delta: number) => {
    const nextIndex = (index + delta + variants.length) % variants.length
    onChange(variants[nextIndex].key)
  }

  useEffect(() => {
    if (disabledKeyboard) return
    const handleKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (isEditableFocus(event.target)) return
      if (event.key === "ArrowLeft") {
        event.preventDefault()
        step(-1)
      } else if (event.key === "ArrowRight") {
        event.preventDefault()
        step(1)
      }
    }
    window.addEventListener("keydown", handleKey)
    return () => window.removeEventListener("keydown", handleKey)
  })

  if (!import.meta.env.DEV) return null

  return (
    <div
      data-prototype-switcher="true"
      className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border border-border bg-popover/95 px-2 py-1 text-xs font-medium text-popover-foreground shadow-lg backdrop-blur max-md:bottom-20"
    >
      <button
        type="button"
        aria-label="Previous variant"
        onClick={() => step(-1)}
        className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
      >
        <ChevronLeft className="size-3.5" aria-hidden="true" />
      </button>
      <span className="px-2 whitespace-nowrap tabular-nums">
        <span className="font-semibold text-primary">{active.key}</span>
        <span className="text-muted-foreground"> · </span>
        {active.label}
      </span>
      <button
        type="button"
        aria-label="Next variant"
        onClick={() => step(1)}
        className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
      >
        <ChevronRight className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  )
}
