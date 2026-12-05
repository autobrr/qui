/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import type { PointerEvent } from "react"
import { useTranslation } from "react-i18next"

import type { RunFacts } from "./run-facts"
import { useRunText } from "./run-text"
import { RunOutcome } from "./RunOutcome"

interface RunRowProps {
  facts: RunFacts
  onOpen: () => void
  onPreload: () => void
}

export function RunRow({ facts, onOpen, onPreload }: RunRowProps) {
  const { t } = useTranslation("crossseed")
  const text = useRunText()
  const { formatClockTime } = useDateTimeFormatters()
  const preloadOn = (kinds: readonly string[]) => (event: PointerEvent) => {
    if (kinds.includes(event.pointerType)) onPreload()
  }

  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        onFocus={onPreload}
        onPointerEnter={preloadOn(["mouse"])}
        onPointerDown={preloadOn(["touch", "pen"])}
        className="grid w-full min-w-0 items-center gap-x-3 rounded-md px-3 text-left text-sm transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:h-16 max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:grid-rows-2 sm:h-11 sm:grid-cols-[6.5rem_6rem_4.5rem_minmax(0,1fr)_8rem]"
      >
        <span className="flex min-w-0 items-center gap-2 max-sm:col-span-2 max-sm:self-end sm:contents">
          <span className="shrink-0 truncate tabular-nums text-foreground">{formatClockTime(new Date(facts.startedAt))}</span>
          <span className="min-w-0 truncate text-muted-foreground">{text.trigger(facts)}</span>
          <span className="flex min-w-0 items-center">
            {facts.dryRun && <Badge variant="outline" size="sm">{t("runHistory.dryRun")}</Badge>}
          </span>
        </span>
        <RunOutcome facts={facts} className="min-w-0 truncate max-sm:self-start" />
        <span className="truncate text-right tabular-nums text-muted-foreground max-sm:self-start">
          {text.checked(facts)}
        </span>
      </button>
    </li>
  )
}
