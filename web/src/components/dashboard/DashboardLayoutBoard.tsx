/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DashboardLayoutDock } from "@/components/dashboard/DashboardLayoutDock"
import { ConditionalCardPlaceholder, DashboardCardSlot, DashboardZoneColumn } from "@/components/dashboard/DashboardLayoutZone"
import { useDashboardLayout } from "@/hooks/useDashboardLayout"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import {
  acknowledgeKnownCards,
  activeZonesForMode,
  addCard,
  allPlacedCards,
  cloneDashboardLayout,
  DEFAULT_DASHBOARD_LAYOUT,
  findZoneOfCard,
  hiddenCardIds,
  hideCard,
  isDashboardCardId,
  moveCardToZone,
  newCardIds,
  parseZoneDropId,
  reorderCardInFlatOrder,
  reorderCardInZone,
  setLayoutColumnMode,
  snapSplitPercent,
  type DashboardCardId,
  type DashboardChartHeight,
  type DashboardColumnMode,
  type DashboardLayout,
  type DashboardZoneId
} from "@/lib/dashboard-layout"
import { cn } from "@/lib/utils"
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent
} from "@dnd-kit/core"
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

export interface DashboardLayoutBoardProps {
  editMode: boolean
  onEditModeChange?: (editMode: boolean) => void
  hasVisibleCard: (id: DashboardCardId) => boolean
  renderCard: (id: DashboardCardId, chartHeight: DashboardChartHeight) => ReactNode
}

export function DashboardLayoutBoard({
  editMode,
  onEditModeChange,
  hasVisibleCard,
  renderCard,
}: DashboardLayoutBoardProps) {
  const { t } = useTranslation("dashboard")
  const isDesktop = useMediaQuery("(min-width: 1024px)")

  const [savedLayout, setSavedLayout] = useDashboardLayout()
  const [draftLayout, setDraftLayout] = useState<DashboardLayout>(() => cloneDashboardLayout(savedLayout))
  const [prevEditMode, setPrevEditMode] = useState(editMode)
  const [showCardShelf, setShowCardShelf] = useState(false)
  const [activeDragId, setActiveDragId] = useState<DashboardCardId | null>(null)
  const [draggingSplit, setDraggingSplit] = useState<number | null>(null)
  const columnsRef = useRef<HTMLDivElement>(null)

  if (editMode !== prevEditMode) {
    setPrevEditMode(editMode)
    if (editMode) {
      setDraftLayout(cloneDashboardLayout(savedLayout))
      setShowCardShelf(newCardIds(savedLayout).length > 0)
    }
  }

  const layout = editMode ? draftLayout : savedLayout
  const splitPercent = draggingSplit ?? layout.splitPercent
  const placed = useMemo(() => allPlacedCards(layout), [layout])
  const hiddenIds = useMemo(() => hiddenCardIds(layout), [layout])
  const unacknowledgedNewIds = useMemo(() => newCardIds(layout), [layout])
  const availableZones = useMemo(() => activeZonesForMode(layout.columnMode), [layout.columnMode])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const resolveDropTarget = (overId: string, zones: DashboardLayout["zones"]): DashboardZoneId | null => {
    const zone = parseZoneDropId(overId)
    if (zone) return zone
    return isDashboardCardId(overId) ? findZoneOfCard(zones, overId) : null
  }

  const handleDragStart = (event: DragStartEvent) => {
    const id = event.active.id
    if (isDashboardCardId(id)) setActiveDragId(id)
  }

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event
    if (!over || !isDashboardCardId(active.id)) return
    const activeId = active.id
    const overId = String(over.id)
    setDraftLayout(prev => {
      const sourceZone = findZoneOfCard(prev.zones, activeId)
      const targetZone = resolveDropTarget(overId, prev.zones)
      if (!sourceZone || !targetZone || sourceZone === targetZone) return prev
      const insertIndex = parseZoneDropId(overId) !== null
        ? prev.zones[targetZone].length
        : isDashboardCardId(overId)
          ? prev.zones[targetZone].indexOf(overId)
          : prev.zones[targetZone].length
      return moveCardToZone(prev, activeId, targetZone, insertIndex < 0 ? prev.zones[targetZone].length : insertIndex)
    })
  }

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragId(null)
    const { active, over } = event
    if (!over || !isDashboardCardId(active.id)) return
    const activeId = active.id
    const overId = String(over.id)
    if (activeId === overId) return
    setDraftLayout(prev => {
      const sourceZone = findZoneOfCard(prev.zones, activeId)
      const targetZone = resolveDropTarget(overId, prev.zones)
      if (!sourceZone || !targetZone || sourceZone !== targetZone || !isDashboardCardId(overId)) return prev
      const fromIndex = prev.zones[sourceZone].indexOf(activeId)
      const toIndex = prev.zones[targetZone].indexOf(overId)
      return reorderCardInZone(prev, sourceZone, fromIndex, toIndex)
    })
  }

  const handleColumnModeChange = (mode: DashboardColumnMode) => {
    setDraftLayout(prev => setLayoutColumnMode(prev, mode))
  }

  const handleMoveToZone = (id: DashboardCardId, target: DashboardZoneId) => {
    setDraftLayout(prev => moveCardToZone(prev, id, target))
  }

  const handleMoveVertical = (id: DashboardCardId, delta: -1 | 1) => {
    setDraftLayout(prev => reorderCardInFlatOrder(prev, id, delta))
  }

  const handleHide = (id: DashboardCardId) => {
    setDraftLayout(prev => hideCard(prev, id))
  }

  const handleAdd = (id: DashboardCardId) => {
    setDraftLayout(prev => addCard(prev, id))
  }

  const handleCancel = () => {
    setDraftLayout(cloneDashboardLayout(savedLayout))
    onEditModeChange?.(false)
  }

  const handleSave = () => {
    if (placed.length === 0) return
    setSavedLayout(acknowledgeKnownCards(draftLayout))
    onEditModeChange?.(false)
    if (typeof toast.success === "function") {
      toast.success(t("layout.savedToast"))
    }
  }

  const startSplitDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const el = columnsRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    let latest = layout.splitPercent
    setDraggingSplit(latest)

    const onMove = (moveEvent: PointerEvent) => {
      const pct = ((moveEvent.clientX - rect.left) / rect.width) * 100
      latest = snapSplitPercent(pct)
      setDraggingSplit(latest)
    }

    const onUp = () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onUp)
      setDraggingSplit(null)
      setDraftLayout(prev => ({ ...prev, splitPercent: latest }))
    }

    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onUp)
  }

  const renderCardWithHeight = (id: DashboardCardId) => renderCard(id, layout.chartHeight)

  const zoneProps = {
    availableZones,
    editMode,
    isDesktop,
    chartHeight: layout.chartHeight,
    hasVisibleCard,
    onMoveToZone: handleMoveToZone,
    onChartHeightChange: (chartHeight: DashboardChartHeight) => setDraftLayout(prev => ({ ...prev, chartHeight })),
    onHide: handleHide,
    renderCard: renderCardWithHeight,
  }

  const col1HasVisible = editMode || layout.zones.col1.some(hasVisibleCard)
  const col2HasVisible = editMode || layout.zones.col2.some(hasVisibleCard)
  const col3HasVisible = editMode || layout.zones.col3.some(hasVisibleCard)
  const twoColBothVisible = col1HasVisible && col2HasVisible
  const threeColVisibleCount = Number(col1HasVisible) + Number(col2HasVisible) + Number(col3HasVisible)

  return (
    <div className={cn("space-y-6", editMode && "pb-36 lg:pb-24")}>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
      >
        {isDesktop ? (
          <>
            <DashboardZoneColumn zone="top" cards={layout.zones.top} {...zoneProps} />

            {layout.columnMode === "1-col" ? (
              <DashboardZoneColumn zone="col1" cards={layout.zones.col1} {...zoneProps} />
            ) : layout.columnMode === "2-col" ? (
              twoColBothVisible ? (
                <div
                  ref={columnsRef}
                  className="relative grid items-start gap-6"
                  style={{
                    gridTemplateColumns: editMode
                      ? `minmax(0, ${splitPercent}fr) 12px minmax(0, ${100 - splitPercent}fr)`
                      : `minmax(0, ${splitPercent}fr) minmax(0, ${100 - splitPercent}fr)`,
                  }}
                >
                  <DashboardZoneColumn zone="col1" cards={layout.zones.col1} {...zoneProps} />

                  {editMode && (
                    <div
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={t("layout.resizeSplit")}
                      onPointerDown={startSplitDrag}
                      className="group relative flex h-full min-h-40 cursor-col-resize items-center justify-center self-stretch"
                    >
                      <div className={cn("h-full w-0.5 rounded-full bg-border transition-colors group-hover:bg-primary", draggingSplit !== null && "w-1 bg-primary")} />
                      <span
                        className={cn(
                          "pointer-events-none absolute top-12 rounded-full border bg-background px-2 py-0.5 text-10 font-medium whitespace-nowrap shadow-sm transition-opacity",
                          draggingSplit !== null ? "border-primary text-primary opacity-100" : "text-muted-foreground opacity-80 group-hover:opacity-100"
                        )}
                      >
                        {splitPercent} / {100 - splitPercent}
                      </span>
                    </div>
                  )}

                  <DashboardZoneColumn zone="col2" cards={layout.zones.col2} {...zoneProps} />
                </div>
              ) : (
                <>
                  <DashboardZoneColumn zone="col1" cards={layout.zones.col1} {...zoneProps} />
                  <DashboardZoneColumn zone="col2" cards={layout.zones.col2} {...zoneProps} />
                </>
              )
            ) : (
              <div
                className={cn(
                  "grid items-start gap-6",
                  threeColVisibleCount >= 3 ? "grid-cols-3" : threeColVisibleCount === 2 ? "grid-cols-2" : "grid-cols-1"
                )}
              >
                <DashboardZoneColumn zone="col1" cards={layout.zones.col1} {...zoneProps} />
                <DashboardZoneColumn zone="col2" cards={layout.zones.col2} {...zoneProps} />
                <DashboardZoneColumn zone="col3" cards={layout.zones.col3} {...zoneProps} />
              </div>
            )}

            <DashboardZoneColumn zone="bottom" cards={layout.zones.bottom} {...zoneProps} />
          </>
        ) : (
          <SortableContext items={placed} strategy={verticalListSortingStrategy}>
            <div className="space-y-6">
              {placed.map((id, index) => {
                const zone = findZoneOfCard(layout.zones, id) ?? "col1"
                return (
                  <DashboardCardSlot
                    key={id}
                    id={id}
                    zone={zone}
                    availableZones={availableZones}
                    editMode={editMode}
                    isDesktop={false}
                    chartHeight={layout.chartHeight}
                    canMoveUp={index > 0}
                    canMoveDown={index < placed.length - 1}
                    onMoveToZone={handleMoveToZone}
                    onMoveVertical={handleMoveVertical}
                    onChartHeightChange={chartHeight => setDraftLayout(prev => ({ ...prev, chartHeight }))}
                    onHide={handleHide}
                    renderCard={renderCardWithHeight}
                  />
                )
              })}
            </div>
          </SortableContext>
        )}

        <DragOverlay>
          {activeDragId && (
            <div className="rounded-xl opacity-95 shadow-2xl ring-2 ring-primary">
              {renderCardWithHeight(activeDragId) ?? <ConditionalCardPlaceholder id={activeDragId} />}
            </div>
          )}
        </DragOverlay>
      </DndContext>

      {editMode && (
        <DashboardLayoutDock
          columnMode={layout.columnMode}
          hiddenIds={hiddenIds}
          newIds={unacknowledgedNewIds}
          placedCount={placed.length}
          isDesktop={isDesktop}
          showCardShelf={showCardShelf}
          onToggleCardShelf={() => setShowCardShelf(v => !v)}
          onColumnModeChange={handleColumnModeChange}
          onSelectPreset={next => setDraftLayout(next)}
          onAddCard={handleAdd}
          onReset={() => setDraftLayout(cloneDashboardLayout(DEFAULT_DASHBOARD_LAYOUT))}
          onCancel={handleCancel}
          onSave={handleSave}
        />
      )}
    </div>
  )
}
