/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from "@/components/ui/tooltip"
import { useRef, useState, type ReactNode } from "react"

export function CellText({ children, className }: { children: ReactNode; className?: string }) {
  const [hovered, setHovered] = useState<{ children: ReactNode; text: string } | null>(null)
  const tooltipOpenRef = useRef(false)

  if (hovered !== null && hovered.children !== children) {
    setHovered(null)
  }

  if (hovered !== null && hovered.children === children) {
    return (
      <Tooltip
        onOpenChange={(nextOpen) => {
          tooltipOpenRef.current = nextOpen
          if (!nextOpen) {
            setHovered(null)
          }
        }}
      >
        <TooltipTrigger asChild openOnTap>
          <span
            data-slot="truncated-text"
            className={className ? `truncate ${className}` : "truncate"}
            onPointerLeave={() => {
              if (!tooltipOpenRef.current) {
                setHovered(null)
              }
            }}
          >
            {children}
          </span>
        </TooltipTrigger>
        <TooltipContent side="top">
          {hovered.text}
        </TooltipContent>
      </Tooltip>
    )
  }

  return (
    <span
      className={className ? `truncate ${className}` : "truncate"}
      onPointerEnter={(event) => {
        const element = event.currentTarget
        if (element.scrollWidth > element.clientWidth) {
          const text = element.textContent
          if (text) {
            tooltipOpenRef.current = false
            setHovered({ children, text })
          }
        }
      }}
    >
      {children}
    </span>
  )
}
