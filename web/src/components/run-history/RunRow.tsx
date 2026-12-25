/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { cn } from "@/lib/utils"
import type { PointerEvent } from "react"
import { useTranslation } from "react-i18next"

import { runOutcome, type RunFacts } from "./run-facts"
import { useRunText } from "./run-text"
import { RunOutcome } from "./RunOutcome"

interface RunRowProps {
  facts: RunFacts
  instances?: string
  onOpen?: () => void
  onPreload?: () => void
}

export function RunRow({ facts, instances, onOpen, onPreload }: RunRowProps) {
  const { t } = useTranslation("crossseed")
  const text = useRunText()
  const { formatClockTime } = useDateTimeFormatters()
  const searched = facts.total !== undefined
  const wraps = facts.recheckCounts !== undefined || runOutcome(facts).kind === "warnings"
  const stacked = wraps && !instances
  const preloadOn = (kinds: readonly string[]) => (event: PointerEvent) => {
    if (kinds.includes(event.pointerType)) onPreload?.()
  }

  return (
    <li>
      <button
        type="button"
        disabled={!onOpen}
        onClick={onOpen}
        onFocus={onPreload}
        onPointerEnter={preloadOn(["mouse"])}
        onPointerDown={preloadOn(["touch", "pen"])}
        className={cn(
          "grid h-16 w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] grid-rows-2 items-center gap-x-3 rounded-md px-2 text-left text-sm transition-colors enabled:hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @xl:h-11 @xl:grid-rows-1",
          searched ? "@xl:grid-cols-[6.5rem_6rem_minmax(0,1fr)_11rem]" : "@xl:grid-cols-[6.5rem_6rem_4.5rem_minmax(0,1fr)_8rem]",
          instances && "@xl:grid-cols-[6.5rem_6rem_minmax(0,2fr)_minmax(0,3fr)_11rem]",
          wraps && "h-auto min-h-16 py-2 @xl:h-auto @xl:min-h-11",
          stacked ? "@max-xl:flex @max-xl:flex-wrap @max-xl:justify-between" : wraps && "@max-xl:grid-rows-[auto_auto] @max-xl:gap-y-1"
        )}
      >
        <span className={cn("flex min-w-0 items-center gap-2 @xl:contents", !stacked && "col-span-2 self-end")}>
          <span className="shrink-0 truncate tabular-nums text-foreground">{formatClockTime(new Date(facts.startedAt))}</span>
          <span className="min-w-0 truncate text-muted-foreground">{text.trigger(facts)}</span>
          {instances && <span className="min-w-0 truncate text-muted-foreground">{instances}</span>}
          {!searched && (
            <span className="flex min-w-0 items-center">
              {facts.dryRun && <Badge variant="outline" size="sm">{t("runHistory.dryRun")}</Badge>}
            </span>
          )}
        </span>
        <RunOutcome facts={facts} className={cn("min-w-0", wraps ? "[overflow-wrap:anywhere]" : "truncate", stacked ? "@max-xl:order-last @max-xl:w-full" : "self-start @xl:self-auto")} />
        <span className={cn("truncate text-right tabular-nums text-muted-foreground", !stacked && "self-start @xl:self-auto")}>
          {text.checked(facts)}
        </span>
      </button>
    </li>
  )
}
