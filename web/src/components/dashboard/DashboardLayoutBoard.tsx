/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { LazyDashboardLayoutEditor } from "@/components/dashboard/lazy-dashboard-layout-editor"
import { useDashboardLayout } from "@/hooks/useDashboardLayout"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { getDisplayProfiles, useClientSettingsSettled, useDisplayProfiles } from "@/lib/client-settings"
import {
  allPlacedCards,
  type DashboardCardId,
  type DashboardChartHeight,
  type DashboardLayout
} from "@/lib/dashboard-layout"
import { cn } from "@/lib/utils"
import { useMemo, type ReactNode } from "react"

export interface DashboardLayoutBoardProps {
  editMode: boolean
  onEditModeChange?: (editMode: boolean) => void
  hasVisibleCard: (id: DashboardCardId) => boolean
  renderCard: (id: DashboardCardId, chartHeight: DashboardChartHeight) => ReactNode
}

function ViewZoneStack({
  cards,
  chartHeight,
  hasVisibleCard,
  renderCard,
}: {
  cards: readonly DashboardCardId[]
  chartHeight: DashboardChartHeight
  hasVisibleCard: (id: DashboardCardId) => boolean
  renderCard: (id: DashboardCardId, chartHeight: DashboardChartHeight) => ReactNode
}) {
  const visible = cards.filter(hasVisibleCard)
  if (visible.length === 0) return null
  return (
    <div className="min-w-0 space-y-6">
      {visible.map(id => {
        const content = renderCard(id, chartHeight)
        if (!content) return null
        return (
          <div key={id} className="@container min-w-0">
            {content}
          </div>
        )
      })}
    </div>
  )
}

export function DashboardLayoutBoard({
  editMode,
  onEditModeChange,
  hasVisibleCard,
  renderCard,
}: DashboardLayoutBoardProps) {
  const isDesktop = useMediaQuery("(min-width: 1024px)")
  const { active: activeProfile } = useDisplayProfiles()
  const [savedLayout, setSavedLayout] = useDashboardLayout()
  const settingsSettled = useClientSettingsSettled()
  const editorLoaded = LazyDashboardLayoutEditor.useLoaded()
  const placed = useMemo(() => allPlacedCards(savedLayout), [savedLayout])
  const canEdit = editMode && settingsSettled
  const handleSaveLayout = (layout: DashboardLayout) => {
    if (getDisplayProfiles().active.id !== activeProfile.id) return false
    setSavedLayout(layout)
    return true
  }

  if (canEdit && editorLoaded) {
    return (
      <LazyDashboardLayoutEditor
        key={activeProfile.id}
        savedLayout={savedLayout}
        isDesktop={isDesktop}
        onSaveLayout={handleSaveLayout}
        onClose={() => onEditModeChange?.(false)}
        hasVisibleCard={hasVisibleCard}
        renderCard={renderCard}
      />
    )
  }

  const col1HasVisible = savedLayout.zones.col1.some(hasVisibleCard)
  const col2HasVisible = savedLayout.zones.col2.some(hasVisibleCard)
  const col3HasVisible = savedLayout.zones.col3.some(hasVisibleCard)
  const twoColBothVisible = col1HasVisible && col2HasVisible
  const threeColVisibleCount = Number(col1HasVisible) + Number(col2HasVisible) + Number(col3HasVisible)

  const zoneProps = {
    chartHeight: savedLayout.chartHeight,
    hasVisibleCard,
    renderCard,
  }

  return (
    <div className="space-y-6">
      {canEdit && (
        <LazyDashboardLayoutEditor
          key={activeProfile.id}
          savedLayout={savedLayout}
          isDesktop={isDesktop}
          onSaveLayout={handleSaveLayout}
          onClose={() => onEditModeChange?.(false)}
          hasVisibleCard={hasVisibleCard}
          renderCard={renderCard}
        />
      )}
      {isDesktop ? (
        <>
          <ViewZoneStack cards={savedLayout.zones.top} {...zoneProps} />

          {savedLayout.columnMode === "1-col" ? (
            <ViewZoneStack cards={savedLayout.zones.col1} {...zoneProps} />
          ) : savedLayout.columnMode === "2-col" ? (
            twoColBothVisible ? (
              <div
                className="relative grid items-start gap-6"
                style={{
                  gridTemplateColumns: `minmax(0, ${savedLayout.splitPercent}fr) minmax(0, ${100 - savedLayout.splitPercent}fr)`,
                }}
              >
                <ViewZoneStack cards={savedLayout.zones.col1} {...zoneProps} />
                <ViewZoneStack cards={savedLayout.zones.col2} {...zoneProps} />
              </div>
            ) : (
              <>
                <ViewZoneStack cards={savedLayout.zones.col1} {...zoneProps} />
                <ViewZoneStack cards={savedLayout.zones.col2} {...zoneProps} />
              </>
            )
          ) : (
            <div
              className={cn(
                "grid items-start gap-6",
                threeColVisibleCount >= 3 ? "grid-cols-3" : threeColVisibleCount === 2 ? "grid-cols-2" : "grid-cols-1"
              )}
            >
              <ViewZoneStack cards={savedLayout.zones.col1} {...zoneProps} />
              <ViewZoneStack cards={savedLayout.zones.col2} {...zoneProps} />
              <ViewZoneStack cards={savedLayout.zones.col3} {...zoneProps} />
            </div>
          )}

          <ViewZoneStack cards={savedLayout.zones.bottom} {...zoneProps} />
        </>
      ) : (
        <ViewZoneStack cards={placed} {...zoneProps} />
      )}
    </div>
  )
}
