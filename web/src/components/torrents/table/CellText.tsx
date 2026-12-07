/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TruncatedText } from "@/components/ui/truncated-text"
import { useState, type ReactNode } from "react"

export function CellText({ children, className }: { children: ReactNode; className?: string }) {
  const [hoveredText, setHoveredText] = useState<ReactNode>(null)
  const hovered = hoveredText !== null && hoveredText === children

  if (hovered) {
    return (
      <TruncatedText
        className={className}
        onPointerLeave={() => setHoveredText(null)}
      >
        {children}
      </TruncatedText>
    )
  }

  return (
    <span
      className={className ? `truncate ${className}` : "truncate"}
      onPointerEnter={(event) => {
        if (event.currentTarget.scrollWidth > event.currentTarget.clientWidth) {
          setHoveredText(children)
        }
      }}
    >
      {children}
    </span>
  )
}
