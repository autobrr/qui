/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { modShortcut } from "@/lib/keyboard"
import { cn } from "@/lib/utils"
import { Search } from "lucide-react"
import { useTranslation } from "react-i18next"
import { openCommandPalette, preloadCommandPalette } from "./open"

export function PaletteTrigger({ className }: { className?: string }) {
  const { t } = useTranslation("common")
  const label = t("commandPalette.placeholder")

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onPointerDown={() => void preloadCommandPalette()}
          onClick={() => openCommandPalette()}
          aria-haspopup="dialog"
          aria-label={label}
          className={cn(
            "flex h-9 w-auto shrink-0 items-center gap-2 rounded-md border border-input bg-transparent px-2.5 text-xs text-muted-foreground shadow-xs outline-none transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30 @[60rem]/header:w-84 @[60rem]/header:px-3",
            className
          )}
        >
          <Search aria-hidden="true" className="size-4 shrink-0" />
          <span className="hidden min-w-0 flex-1 truncate text-left @[60rem]/header:inline">{label}</span>
          <kbd className="shrink-0 rounded border px-1.5 font-sans text-10 font-medium">{modShortcut("K")}</kbd>
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
