/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { modShortcut } from "@/lib/keyboard"
import { cn } from "@/lib/utils"
import { Search } from "lucide-react"
import { useTranslation } from "react-i18next"
import { openCommandPalette } from "./open"

export function PaletteTrigger({ className }: { className?: string }) {
  const { t } = useTranslation("common")

  return (
    <button
      type="button"
      onClick={() => openCommandPalette()}
      aria-haspopup="dialog"
      className={cn(
        "flex h-9 w-84 min-w-0 items-center gap-2 rounded-md border border-input bg-transparent px-3 text-xs text-muted-foreground shadow-xs outline-none transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30",
        className
      )}
    >
      <Search aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate text-left">{t("commandPalette.placeholder")}</span>
      <kbd className="shrink-0 rounded border px-1.5 font-sans text-10 font-medium">{modShortcut("K")}</kbd>
    </button>
  )
}
