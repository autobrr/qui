/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTranslation } from "react-i18next"

const MAX_HEADER_KEYS = 4

interface GroupHeaderProps {
  readonly title: string
  readonly count: number
  readonly matchCount?: number
  readonly description: string
  readonly isOpen: boolean
  readonly activeKeyLabels?: readonly string[]
}

export function GroupHeader({ title, count, matchCount, description, isOpen, activeKeyLabels }: GroupHeaderProps) {
  const { t } = useTranslation("settings")
  const keyCount = activeKeyLabels?.length ?? 0
  const showPreview = !isOpen && keyCount > 0
  const visibleKeys = activeKeyLabels ? activeKeyLabels.slice(0, MAX_HEADER_KEYS) : []
  const overflowCount = keyCount > MAX_HEADER_KEYS ? keyCount - MAX_HEADER_KEYS : 0

  return (
    <div className="flex min-w-0 flex-1 items-center justify-between gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-sm font-semibold text-foreground">{title}</span>
          {" "}
          <span className="text-xs font-normal tabular-nums text-muted-foreground">
            {matchCount === undefined ? count : t("shortcuts.search.matchCount", { shown: matchCount, total: count })}
          </span>
        </div>
        <p className="mt-0.5 text-xs font-normal text-muted-foreground">{description}</p>
      </div>
      {showPreview && (
        <>
          <div aria-hidden="true" className="flex shrink-0 items-center gap-1 max-sm:hidden">
            {visibleKeys.map((keyLabel, index) => (
              <kbd
                key={`${keyLabel}:${index}`}
                className="inline-flex h-6 min-w-6 items-center justify-center rounded bg-muted px-1.5 font-sans text-xs font-medium text-foreground"
              >
                {keyLabel}
              </kbd>
            ))}
            {overflowCount > 0 && (
              <span className="ml-0.5 text-xs font-normal tabular-nums text-muted-foreground">
                +{overflowCount}
              </span>
            )}
          </div>
          <span className="hidden shrink-0 text-xs font-normal tabular-nums text-muted-foreground max-sm:inline">
            {" "}
            {t("shortcuts.keyCount", { count: keyCount })}
          </span>
        </>
      )}
    </div>
  )
}
