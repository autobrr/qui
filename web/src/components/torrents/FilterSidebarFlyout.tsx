/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/* eslint-disable */

import { FilterClearButton } from "@/components/torrents/FilterClearButton"
import {
  FilterHeaderButton,
  SECTIONS,
  UNCAPPED,
  type RenderSidebarOptions,
  type SectionKey
} from "@/components/torrents/FilterSidebarPrototypeShared"
import { Badge } from "@/components/ui/badge"
import type { TorrentFilters } from "@/types"
import { PanelLeftClose, Pin, X } from "lucide-react"
import type { RefObject, ReactNode } from "react"
import { useTranslation } from "react-i18next"

export type FlyoutState = { kind: "closed" } | { kind: "section"; section: SectionKey } | { kind: "hidden" }

interface FilterSidebarFlyoutProps {
  flyout: FlyoutState
  flyoutRef: RefObject<HTMLDivElement | null>
  focusedSection: boolean
  fromHidden: boolean
  left: number
  width: number
  instanceId: number
  filters: TorrentFilters
  totalActiveFilters: number
  renderSidebar: (options?: RenderSidebarOptions) => ReactNode
  onClose: () => void
  onDockIcons: () => void
  onPinFull: () => void
}

export function FilterSidebarFlyout({
  flyout,
  flyoutRef,
  focusedSection,
  fromHidden,
  left,
  width,
  instanceId,
  filters,
  totalActiveFilters,
  renderSidebar,
  onClose,
  onDockIcons,
  onPinFull,
}: FilterSidebarFlyoutProps) {
  const { t } = useTranslation("torrents")

  if (flyout.kind === "closed") return null

  const activeSectionMeta = flyout.kind === "section"
    ? SECTIONS.find(section => section.key === flyout.section) ?? null
    : null
  const activeSectionCount = activeSectionMeta ? activeSectionMeta.count(filters) : 0

  const fullHeaderActions = (
    <>
      {fromHidden && (
        <FilterHeaderButton label="Dock as icons" onClick={onDockIcons}>
          <PanelLeftClose className="size-4" />
        </FilterHeaderButton>
      )}
      <FilterHeaderButton label="Keep open" onClick={onPinFull}>
        <Pin className="size-4" />
      </FilterHeaderButton>
    </>
  )

  return (
    <>
      <div
        className="absolute inset-y-0 right-0 z-30 hidden bg-black/15 md:block"
        style={{ left }}
        onPointerDown={onClose}
      />
      <div
        ref={flyoutRef}
        className="absolute inset-y-0 z-40 hidden flex-col border-r bg-background shadow-xl md:flex"
        style={{ left, width }}
      >
        {flyout.kind === "section" && focusedSection && activeSectionMeta ? (
          <>
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 py-1.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <activeSectionMeta.icon className="size-4 shrink-0 text-muted-foreground" />
                <h3 className="truncate text-sm font-semibold">{t(activeSectionMeta.labelKey)}</h3>
                {activeSectionCount > 0 && <Badge variant="secondary" size="sm">{activeSectionCount}</Badge>}
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <FilterHeaderButton label="Keep full sidebar open" onClick={onPinFull}>
                  <Pin className="size-4" />
                </FilterHeaderButton>
                <FilterHeaderButton label="Close" onClick={onClose}>
                  <X className="size-4" />
                </FilterHeaderButton>
              </div>
            </div>
            {totalActiveFilters > 0 && (
              <div className="flex shrink-0 items-center justify-end border-b border-border/40 px-3 py-1">
                <FilterClearButton instanceId={instanceId} />
              </div>
            )}
            <div data-prototype-only={flyout.section} className="min-h-0 flex-1 overflow-hidden">
              {renderSidebar({ className: `${UNCAPPED} border-r-0! bg-transparent!` })}
            </div>
          </>
        ) : (
          renderSidebar({
            className: `${UNCAPPED} border-r-0! bg-transparent!`,
            headerActions: fullHeaderActions,
          })
        )}
      </div>
    </>
  )
}
