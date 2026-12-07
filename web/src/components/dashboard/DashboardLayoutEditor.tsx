/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DashboardLayoutDock } from "@/components/dashboard/DashboardLayoutDock"
import { ConditionalCardPlaceholder, DashboardCardSlot, DashboardZoneColumn } from "@/components/dashboard/DashboardLayoutZone"
import {
  acknowledgeKnownCards,
  activeZonesForMode,
  addCard,
  allPlacedCards,
  clampSplitPercent,
  cloneDashboardLayout,
  DEFAULT_DASHBOARD_LAYOUT,
  DEFAULT_SPLIT_PERCENT,
  findZoneOfCard,
  hiddenCardIds,
  hideCard,
  isDashboardCardId,
  MAX_SPLIT_PERCENT,
  MIN_SPLIT_PERCENT,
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
import {
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode
} from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

export interface DashboardLayoutEditorProps {
  savedLayout: DashboardLayout
  isDesktop: boolean
  onSaveLayout: (layout: DashboardLayout) => boolean | void
  onClose: () => void
  hasVisibleCard: (id: DashboardCardId) => boolean
  renderCard: (id: DashboardCardId, chartHeight: DashboardChartHeight) => ReactNode
}

export function DashboardLayoutEditor({
  savedLayout,
  isDesktop,
  onSaveLayout,
  onClose,
  hasVisibleCard,
  renderCard,
}: DashboardLayoutEditorProps) {
  const { t } = useTranslation("dashboard")
  const [draftState, setDraftState] = useState<{ layout: DashboardLayout; crossZoneOverId: string | null }>(() => ({
    layout: cloneDashboardLayout(savedLayout),
    crossZoneOverId: null,
  }))
  const draftLayout = draftState.layout
  const setDraftLayout = (next: DashboardLayout | ((prev: DashboardLayout) => DashboardLayout)) => {
    setDraftState(prev => ({
      layout: typeof next === "function" ? next(prev.layout) : next,
      crossZoneOverId: null,
    }))
  }
  const [showCardShelf, setShowCardShelf] = useState(() => newCardIds(savedLayout).length > 0)
  const [activeDragId, setActiveDragId] = useState<DashboardCardId | null>(null)
  const [draggingSplit, setDraggingSplit] = useState<number | null>(null)
  const columnsRef = useRef<HTMLDivElement>(null)
  const dragStartLayoutRef = useRef<DashboardLayout | null>(null)

  const splitPercent = draggingSplit ?? draftLayout.splitPercent
  const placed = useMemo(() => allPlacedCards(draftLayout), [draftLayout])
  const hiddenIds = useMemo(() => hiddenCardIds(draftLayout), [draftLayout])
  const unacknowledgedNewIds = useMemo(() => newCardIds(draftLayout), [draftLayout])
  const availableZones = useMemo(() => activeZonesForMode(draftLayout.columnMode), [draftLayout.columnMode])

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
    if (!isDashboardCardId(id)) return
    dragStartLayoutRef.current = cloneDashboardLayout(draftLayout)
    setDraftState(prev => prev.crossZoneOverId === null ? prev : { ...prev, crossZoneOverId: null })
    setActiveDragId(id)
  }

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event
    if (!over || !isDashboardCardId(active.id)) return
    const activeId = active.id
    const overId = String(over.id)
    setDraftState(prev => {
      const sourceZone = findZoneOfCard(prev.layout.zones, activeId)
      const targetZone = resolveDropTarget(overId, prev.layout.zones)
      if (!sourceZone || !targetZone || sourceZone === targetZone) {
        return prev.crossZoneOverId === null || prev.crossZoneOverId === overId
          ? prev
          : { ...prev, crossZoneOverId: null }
      }
      let insertIndex: number
      if (parseZoneDropId(overId) !== null || !isDashboardCardId(overId)) {
        insertIndex = prev.layout.zones[targetZone].length
      } else {
        const overZoneIndex = prev.layout.zones[targetZone].indexOf(overId)
        if (overZoneIndex < 0) {
          insertIndex = prev.layout.zones[targetZone].length
        } else if (!isDesktop) {
          const flat = allPlacedCards(prev.layout)
          insertIndex = flat.indexOf(activeId) < flat.indexOf(overId) ? overZoneIndex + 1 : overZoneIndex
        } else {
          insertIndex = overZoneIndex
        }
      }
      return {
        layout: moveCardToZone(prev.layout, activeId, targetZone, insertIndex),
        crossZoneOverId: overId,
      }
    })
  }

  const handleDragCancel = () => {
    setActiveDragId(null)
    if (dragStartLayoutRef.current) {
      setDraftLayout(dragStartLayoutRef.current)
      dragStartLayoutRef.current = null
    }
  }

  const handleDragEnd = (event: DragEndEvent) => {
    dragStartLayoutRef.current = null
    setActiveDragId(null)
    const { active, over } = event
    if (!over || !isDashboardCardId(active.id)) {
      setDraftState(prev => prev.crossZoneOverId === null ? prev : { ...prev, crossZoneOverId: null })
      return
    }
    const activeId = active.id
    const overId = String(over.id)
    if (activeId === overId) {
      setDraftState(prev => prev.crossZoneOverId === null ? prev : { ...prev, crossZoneOverId: null })
      return
    }
    setDraftState(prev => {
      if (prev.crossZoneOverId === overId) {
        return { ...prev, crossZoneOverId: null }
      }
      const sourceZone = findZoneOfCard(prev.layout.zones, activeId)
      const targetZone = resolveDropTarget(overId, prev.layout.zones)
      if (!sourceZone || !targetZone || sourceZone !== targetZone || !isDashboardCardId(overId)) {
        return prev.crossZoneOverId === null ? prev : { ...prev, crossZoneOverId: null }
      }
      const fromIndex = prev.layout.zones[sourceZone].indexOf(activeId)
      const toIndex = prev.layout.zones[targetZone].indexOf(overId)
      return {
        layout: reorderCardInZone(prev.layout, sourceZone, fromIndex, toIndex),
        crossZoneOverId: null,
      }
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

  const handleSave = () => {
    if (placed.length === 0) return
    const saved = onSaveLayout(acknowledgeKnownCards(draftLayout))
    onClose()
    if (saved !== false && typeof toast.success === "function") {
      toast.success(t("layout.savedToast"))
    }
  }

  const startSplitDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const el = columnsRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    let latest = draftLayout.splitPercent
    setDraggingSplit(latest)

    const onMove = (moveEvent: PointerEvent) => {
      const pct = ((moveEvent.clientX - rect.left) / rect.width) * 100
      latest = snapSplitPercent(pct)
      setDraggingSplit(latest)
    }

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onCancel)
      setDraggingSplit(null)
    }

    const onUp = () => {
      cleanup()
      setDraftLayout(prev => ({ ...prev, splitPercent: latest }))
    }

    const onCancel = () => {
      cleanup()
    }

    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onCancel)
  }

  const handleSplitKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    let nextSplit: number | null = null
    switch (event.key) {
      case "ArrowLeft":
        nextSplit = clampSplitPercent(splitPercent - 2)
        break
      case "ArrowRight":
        nextSplit = clampSplitPercent(splitPercent + 2)
        break
      case "Home":
        nextSplit = MIN_SPLIT_PERCENT
        break
      case "End":
        nextSplit = MAX_SPLIT_PERCENT
        break
      case "Enter":
      case "0":
        nextSplit = DEFAULT_SPLIT_PERCENT
        break
      default:
        return
    }
    event.preventDefault()
    setDraftLayout(prev => ({ ...prev, splitPercent: nextSplit }))
  }

  const renderCardWithHeight = (id: DashboardCardId) => renderCard(id, draftLayout.chartHeight)

  const zoneProps = {
    availableZones,
    editMode: true,
    isDesktop,
    chartHeight: draftLayout.chartHeight,
    hasVisibleCard,
    onMoveToZone: handleMoveToZone,
    onChartHeightChange: (chartHeight: DashboardChartHeight) => setDraftLayout(prev => ({ ...prev, chartHeight })),
    onHide: handleHide,
    renderCard: renderCardWithHeight,
  }

  return (
    <div className="space-y-6 pb-36 lg:pb-24">
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragCancel={handleDragCancel}
        onDragEnd={handleDragEnd}
      >
        {isDesktop ? (
          <>
            <DashboardZoneColumn zone="top" cards={draftLayout.zones.top} {...zoneProps} />

            {draftLayout.columnMode === "1-col" ? (
              <DashboardZoneColumn zone="col1" cards={draftLayout.zones.col1} {...zoneProps} />
            ) : draftLayout.columnMode === "2-col" ? (
              <div
                ref={columnsRef}
                className="relative grid items-start gap-6"
                style={{
                  gridTemplateColumns: `minmax(0, ${splitPercent}fr) 12px minmax(0, ${100 - splitPercent}fr)`,
                }}
              >
                <DashboardZoneColumn zone="col1" cards={draftLayout.zones.col1} {...zoneProps} />

                <div
                  role="separator"
                  tabIndex={0}
                  aria-orientation="vertical"
                  aria-label={t("layout.resizeSplit")}
                  aria-valuenow={splitPercent}
                  aria-valuemin={MIN_SPLIT_PERCENT}
                  aria-valuemax={MAX_SPLIT_PERCENT}
                  aria-valuetext={`${splitPercent}% / ${100 - splitPercent}%`}
                  onPointerDown={startSplitDrag}
                  onKeyDown={handleSplitKeyDown}
                  className="group relative flex h-full min-h-40 cursor-col-resize touch-none items-center justify-center self-stretch rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                >
                  <div className={cn("h-full w-0.5 rounded-full bg-border transition-colors group-hover:bg-primary group-focus-visible:bg-primary", draggingSplit !== null && "w-1 bg-primary")} />
                  <span
                    className={cn(
                      "pointer-events-none absolute top-12 rounded-full border bg-background px-2 py-0.5 text-10 font-medium whitespace-nowrap shadow-sm transition-opacity",
                      draggingSplit !== null ? "border-primary text-primary opacity-100" : "text-muted-foreground opacity-80 group-hover:opacity-100 group-focus-visible:opacity-100"
                    )}
                  >
                    {splitPercent} / {100 - splitPercent}
                  </span>
                </div>

                <DashboardZoneColumn zone="col2" cards={draftLayout.zones.col2} {...zoneProps} />
              </div>
            ) : (
              <div className="grid grid-cols-3 items-start gap-6">
                <DashboardZoneColumn zone="col1" cards={draftLayout.zones.col1} {...zoneProps} />
                <DashboardZoneColumn zone="col2" cards={draftLayout.zones.col2} {...zoneProps} />
                <DashboardZoneColumn zone="col3" cards={draftLayout.zones.col3} {...zoneProps} />
              </div>
            )}

            <DashboardZoneColumn zone="bottom" cards={draftLayout.zones.bottom} {...zoneProps} />
          </>
        ) : (
          <SortableContext items={placed} strategy={verticalListSortingStrategy}>
            <div className="space-y-6">
              {placed.map((id, index) => {
                const zone = findZoneOfCard(draftLayout.zones, id) ?? "col1"
                return (
                  <DashboardCardSlot
                    key={id}
                    id={id}
                    zone={zone}
                    availableZones={availableZones}
                    editMode={true}
                    isDesktop={false}
                    chartHeight={draftLayout.chartHeight}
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
            <div inert aria-hidden="true" className="pointer-events-none select-none rounded-xl opacity-95 shadow-2xl ring-2 ring-primary">
              {renderCardWithHeight(activeDragId) ?? <ConditionalCardPlaceholder id={activeDragId} />}
            </div>
          )}
        </DragOverlay>
      </DndContext>

      <DashboardLayoutDock
        columnMode={draftLayout.columnMode}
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
        onCancel={onClose}
        onSave={handleSave}
      />
    </div>
  )
}
