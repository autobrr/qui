/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useState } from "react"
import { useTranslation } from "react-i18next"

import { useNow } from "@/hooks/useNow"
import { cn } from "@/lib/utils"

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const seconds = String(total % 60).padStart(2, "0")
  return `${Math.floor(total / 60)}:${seconds}`
}

export function Elapsed({ className }: { className?: string }) {
  const { t } = useTranslation("settings")
  const [since] = useState(Date.now)
  const now = useNow(1000)
  return (
    <span className={cn("text-xs tabular-nums text-muted-foreground", className)}>
      {t("application.elapsed.clock", { time: formatElapsed(now - since) })}
    </span>
  )
}
