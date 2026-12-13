/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { cn } from "@/lib/utils"
import type { PointerEvent } from "react"
import { useTranslation } from "react-i18next"

import type { RunFacts } from "./run-facts"
import { useRunText } from "./run-text"
import { RunOutcome } from "./RunOutcome"

interface RunRowProps {
  facts: RunFacts
  onOpen?: () => void
  onPreload?: () => void
}

export function RunRow({ facts, onOpen, onPreload }: RunRowProps) {
  const { t } = useTranslation("crossseed")
  const text = useRunText()
  const { formatClockTime } = useDateTimeFormatters()
  const searched = facts.total !== undefined
  const rechecks = facts.library?.recheckCounts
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
          rechecks && "h-auto min-h-16 py-2 @max-xl:flex @max-xl:flex-wrap @max-xl:justify-between @xl:h-auto @xl:min-h-11"
        )}
      >
        <span className={cn("flex min-w-0 items-center gap-2 @xl:contents", !rechecks && "col-span-2 self-end")}>
          <span className="shrink-0 truncate tabular-nums text-foreground">{formatClockTime(new Date(facts.startedAt))}</span>
          <span className="min-w-0 truncate text-muted-foreground">{text.trigger(facts)}</span>
          {!searched && (
            <span className="flex min-w-0 items-center">
              {facts.dryRun && <Badge variant="outline" size="sm">{t("runHistory.dryRun")}</Badge>}
            </span>
          )}
        </span>
        <RunOutcome facts={facts} className={cn("min-w-0", rechecks ? "[overflow-wrap:anywhere] @max-xl:order-last @max-xl:w-full" : "truncate self-start @xl:self-auto")} />
        <span className={cn("truncate text-right tabular-nums text-muted-foreground", !rechecks && "self-start @xl:self-auto")}>
          {text.checked(facts)}
        </span>
      </button>
    </li>
  )
}
