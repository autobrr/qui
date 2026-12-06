/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/* eslint-disable */

import type { ActiveChip, StatusEntry, useTriStateGesture } from "@/components/torrents/FilterSidebarAdaptiveData"
import { formatCompactCount, stateButtonClass, type TriState } from "@/components/torrents/FilterSidebarPrototypeShared"
import { Badge } from "@/components/ui/badge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedText } from "@/components/ui/truncated-text"
import { cn } from "@/lib/utils"
import { ChevronDown, ChevronRight, GitBranch, Minus, Search, X } from "lucide-react"

export function rowAriaLabel(label: string, state: TriState, count: number): string {
  if (state === "include") return `${label} (${count}, included)`
  if (state === "exclude") return `${label} (${count}, excluded)`
  return `${label} (${count})`
}

export function CompactSectionHeading({
  title,
  activeCount,
  collapsed,
  onToggleCollapse,
  onSearch,
}: {
  title: string
  activeCount: number
  collapsed: boolean
  onToggleCollapse: () => void
  onSearch: () => void
}) {
  return (
    <div className="mb-1 flex items-center justify-between gap-1 px-0.5">
      <button
        type="button"
        onClick={onToggleCollapse}
        aria-expanded={!collapsed}
        className="flex min-w-0 flex-1 items-center gap-1 rounded px-0.5 py-0.5 text-left text-10 font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
      >
        {collapsed ? <ChevronRight className="size-3 shrink-0" /> : <ChevronDown className="size-3 shrink-0" />}
        <span className="truncate">{title}</span>
        {activeCount > 0 && (
          <Badge variant="secondary" size="sm" className="ml-0.5 h-3.5 px-1 text-10">
            {activeCount}
          </Badge>
        )}
      </button>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={onSearch}
            aria-label={`Search & manage ${title}`}
            className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Search className="size-3" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="right" className="text-xs">Search &amp; manage {title}</TooltipContent>
      </Tooltip>
    </div>
  )
}

export function ActiveFilterStrip({ chips }: { chips: ActiveChip[] }) {
  if (chips.length === 0) return null
  return (
    <div className="py-1.5">
      <div className="flex flex-wrap gap-1">
        {chips.map((chip) => (
          <button
            key={chip.key}
            type="button"
            onClick={chip.onRemove}
            aria-label={`Remove ${chip.kind === "exclude" ? "excluded " : ""}${chip.label}`}
            className={cn(
              "inline-flex max-w-full items-center gap-1 rounded-full px-1.5 py-0.5 text-10 font-medium transition-colors",
              chip.kind === "exclude"
                ? "bg-destructive/15 text-destructive hover:bg-destructive/25"
                : chip.kind === "expr"
                  ? "bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25"
                  : "bg-primary/15 text-primary hover:bg-primary/25"
            )}
          >
            {chip.kind === "exclude" && <Minus className="size-2.5 shrink-0" />}
            {chip.kind === "expr" && <GitBranch className="size-2.5 shrink-0" />}
            <span className="truncate">{chip.label}</span>
            <X className="size-2.5 shrink-0 opacity-75" />
          </button>
        ))}
      </div>
    </div>
  )
}

export function CompactStatusList({
  isGrid,
  statuses,
  extraCount,
  showAll,
  gesture,
  onToggleStatus,
  onToggleShowAll,
}: {
  isGrid: boolean
  statuses: StatusEntry[]
  extraCount: number
  showAll: boolean
  gesture: ReturnType<typeof useTriStateGesture>
  onToggleStatus: (value: string, exclude: boolean) => void
  onToggleShowAll: () => void
}) {
  return (
    <>
      {isGrid ? (
        <div className="grid grid-cols-2 gap-1">
          {statuses.map(({ meta, fullLabel, count, state }) => (
            <Tooltip key={meta.value}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  {...gesture.bind(`status:${meta.value}`, (exclude) => onToggleStatus(meta.value, exclude))}
                  className={cn(
                    "flex min-w-0 items-center justify-between gap-1 rounded-md border border-border/40 px-1.5 py-1 text-xs tabular-nums transition-colors",
                    stateButtonClass(state)
                  )}
                  aria-label={rowAriaLabel(fullLabel, state, count)}
                  aria-pressed={state !== "neutral"}
                >
                  <span className="flex min-w-0 items-center gap-1">
                    {state === "exclude"
                      ? <Minus className="size-3 shrink-0" />
                      : <meta.icon className={cn("size-3 shrink-0", state === "neutral" && meta.toneClass)} />}
                    <span className="truncate text-10 font-medium">{meta.chipLabel}</span>
                  </span>
                  <span className="shrink-0 text-10 opacity-75">{formatCompactCount(count)}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent side="right" className="text-xs">
                {fullLabel} · {count}
                <span className="block opacity-70">Ctrl/Cmd+click to exclude</span>
              </TooltipContent>
            </Tooltip>
          ))}
        </div>
      ) : (
        <div className="space-y-0.5">
          {statuses.map(({ meta, fullLabel, count, state }) => (
            <button
              key={meta.value}
              type="button"
              {...gesture.bind(`status:${meta.value}`, (exclude) => onToggleStatus(meta.value, exclude))}
              className={cn(
                "flex w-full items-center justify-between gap-1.5 rounded px-1.5 py-1 text-xs transition-colors",
                stateButtonClass(state)
              )}
              aria-label={rowAriaLabel(fullLabel, state, count)}
              aria-pressed={state !== "neutral"}
            >
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                {state === "exclude"
                  ? <Minus className="size-3.5 shrink-0" />
                  : <meta.icon className={cn("size-3.5 shrink-0 opacity-85", state === "neutral" && meta.toneClass)} />}
                <TruncatedText className="min-w-0 flex-1 text-left" tooltipContent={`${fullLabel} · Ctrl/Cmd+click to exclude`}>
                  {meta.shortLabel}
                </TruncatedText>
              </span>
              <span className="shrink-0 text-10 tabular-nums opacity-70">{formatCompactCount(count)}</span>
            </button>
          ))}
        </div>
      )}
      {extraCount > 0 && (
        <button
          type="button"
          onClick={onToggleShowAll}
          className="mt-1 w-full rounded px-1.5 py-0.5 text-left text-10 font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground"
        >
          {showAll ? "Show fewer statuses" : `+${extraCount} more statuses`}
        </button>
      )}
    </>
  )
}
