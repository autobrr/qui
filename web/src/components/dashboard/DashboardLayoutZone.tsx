/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  DASHBOARD_CARD_SPECS,
  DASHBOARD_CHART_HEIGHTS,
  zoneDropId,
  type DashboardCardId,
  type DashboardChartHeight,
  type DashboardZoneId
} from "@/lib/dashboard-layout"
import { themeArea } from "@/lib/theme-areas"
import { cn } from "@/lib/utils"
import { useDroppable } from "@dnd-kit/core"
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  BarChart3,
  CheckCircle2,
  EyeOff,
  GripVertical,
  HardDrive,
  Layers,
  Server,
  type LucideIcon
} from "lucide-react"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"

const CARD_ICONS: Record<DashboardCardId, LucideIcon> = {
  "speed-chart": Activity,
  instances: Server,
  "top-trackers": BarChart3,
  "needs-attention": AlertTriangle,
  storage: HardDrive,
  library: Layers,
}

function emptyHintKey(id: DashboardCardId): "layout.emptyHints.needs-attention" | "layout.emptyHints.storage" | "layout.emptyHints.top-trackers" {
  switch (id) {
    case "storage":
      return "layout.emptyHints.storage"
    case "top-trackers":
      return "layout.emptyHints.top-trackers"
    default:
      return "layout.emptyHints.needs-attention"
  }
}

export function ConditionalCardPlaceholder({ id }: { id: DashboardCardId }) {
  const { t } = useTranslation("dashboard")
  const Icon = CARD_ICONS[id]
  return (
    <Card {...themeArea("dashboard-card")} className="gap-3 border-dashed bg-muted/20 py-4">
      <CardHeader className="flex items-center justify-between gap-2 px-4 lg:px-6">
        <div className="flex items-center gap-2">
          <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
          <CardTitle className="text-muted-foreground">{t(`layout.cards.${id}`)}</CardTitle>
        </div>
        <Badge variant="outline" size="sm">{t("layout.autoHides")}</Badge>
      </CardHeader>
      <CardContent className="px-4 lg:px-6">
        <div className="flex items-center gap-2 rounded-md border border-dashed border-border/80 bg-background/50 px-3 py-2.5 text-xs text-muted-foreground">
          <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden="true" />
          <span>{t(emptyHintKey(id))}</span>
        </div>
      </CardContent>
    </Card>
  )
}

export interface DashboardCardSlotProps {
  id: DashboardCardId
  zone: DashboardZoneId
  availableZones: readonly DashboardZoneId[]
  editMode: boolean
  isDesktop: boolean
  chartHeight: DashboardChartHeight
  canMoveUp?: boolean
  canMoveDown?: boolean
  onMoveToZone: (id: DashboardCardId, target: DashboardZoneId) => void
  onMoveVertical?: (id: DashboardCardId, delta: -1 | 1) => void
  onChartHeightChange: (height: DashboardChartHeight) => void
  onHide: (id: DashboardCardId) => void
  renderCard: (id: DashboardCardId) => ReactNode
}

export function DashboardCardSlot({
  id,
  zone,
  availableZones,
  editMode,
  isDesktop,
  chartHeight,
  canMoveUp = false,
  canMoveDown = false,
  onMoveToZone,
  onMoveVertical,
  onChartHeightChange,
  onHide,
  renderCard,
}: DashboardCardSlotProps) {
  const { t } = useTranslation("dashboard")
  const spec = DASHBOARD_CARD_SPECS[id]
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: !editMode,
  })

  const content = renderCard(id)
  if (!editMode && content === null) {
    return null
  }

  const cardLabel = t(`layout.cards.${id}`)

  if (!editMode) {
    return <div className="min-w-0">{content}</div>
  }

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("min-w-0", isDragging && "opacity-30")}
    >
      <div className="rounded-xl border border-dashed border-primary/40 bg-card/30">
        <div className="flex items-center gap-1.5 rounded-t-xl border-b border-dashed border-border/80 bg-muted/45 px-2.5 py-1.5">
          <button
            type="button"
            {...attributes}
            {...listeners}
            aria-label={t("layout.dragCard", { card: cardLabel })}
            className="flex min-w-0 cursor-grab touch-none items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-foreground hover:bg-background/80 active:cursor-grabbing"
          >
            <GripVertical className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate">{cardLabel}</span>
          </button>

          <div className="ml-auto flex shrink-0 items-center gap-1">
            {spec.scalableHeight && (
              <Tabs
                value={chartHeight}
                onValueChange={value => {
                  if (value === "compact" || value === "standard" || value === "tall") {
                    onChartHeightChange(value)
                  }
                }}
              >
                <TabsList aria-label={t("layout.chartHeight.label")} className="h-7">
                  {DASHBOARD_CHART_HEIGHTS.map(height => (
                    <TabsTrigger key={height} value={height} className="px-1.5 text-10">
                      {t(`layout.chartHeight.${height}`)}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            )}

            {isDesktop ? (
              <DropdownMenu>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" variant="ghost" size="icon" aria-label={t("layout.moveToZone", { card: cardLabel })} className="size-7">
                        <ArrowRightLeft className="size-3.5" aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent>{t("layout.moveToZoneShort")}</TooltipContent>
                </Tooltip>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>{t("layout.moveToZoneShort")}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {availableZones.map(target => (
                    <DropdownMenuItem
                      key={target}
                      disabled={target === zone}
                      onClick={() => onMoveToZone(id, target)}
                    >
                      {t(`layout.zones.${target}`)}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : onMoveVertical ? (
              <div className="flex items-center rounded-md border bg-background/70 p-0.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={!canMoveUp}
                  aria-label={t("layout.moveUp", { card: cardLabel })}
                  onClick={() => onMoveVertical(id, -1)}
                  className="size-6"
                >
                  <ArrowUp className="size-3.5" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={!canMoveDown}
                  aria-label={t("layout.moveDown", { card: cardLabel })}
                  onClick={() => onMoveVertical(id, 1)}
                  className="size-6"
                >
                  <ArrowDown className="size-3.5" aria-hidden="true" />
                </Button>
              </div>
            ) : null}

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("layout.hideCard", { card: cardLabel })}
                  onClick={() => onHide(id)}
                  className="size-7"
                >
                  <EyeOff className="size-3.5" aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t("layout.hideCardShort")}</TooltipContent>
            </Tooltip>
          </div>
        </div>

        <div inert className="pointer-events-none select-none [&>div]:rounded-t-none [&>div]:border-0 [&>div]:shadow-none">
          {content ?? <ConditionalCardPlaceholder id={id} />}
        </div>
      </div>
    </div>
  )
}

export interface DashboardZoneColumnProps {
  zone: DashboardZoneId
  cards: readonly DashboardCardId[]
  availableZones: readonly DashboardZoneId[]
  editMode: boolean
  isDesktop: boolean
  chartHeight: DashboardChartHeight
  hasVisibleCard: (id: DashboardCardId) => boolean
  onMoveToZone: (id: DashboardCardId, target: DashboardZoneId) => void
  onChartHeightChange: (height: DashboardChartHeight) => void
  onHide: (id: DashboardCardId) => void
  renderCard: (id: DashboardCardId) => ReactNode
  className?: string
}

export function DashboardZoneColumn({
  zone,
  cards,
  availableZones,
  editMode,
  isDesktop,
  chartHeight,
  hasVisibleCard,
  onMoveToZone,
  onChartHeightChange,
  onHide,
  renderCard,
  className,
}: DashboardZoneColumnProps) {
  const { t } = useTranslation("dashboard")
  const { setNodeRef, isOver } = useDroppable({ id: zoneDropId(zone), disabled: !editMode })

  const visibleCards = editMode ? cards : cards.filter(hasVisibleCard)
  if (!editMode && visibleCards.length === 0) {
    return null
  }

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "min-w-0 space-y-6 transition-colors duration-150 motion-reduce:transition-none",
        editMode && "rounded-xl border border-dashed border-border/80 bg-muted/15 p-3",
        editMode && isOver && "border-primary bg-primary/5",
        className
      )}
    >
      {editMode && (
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
          <span>{t(`layout.zones.${zone}`)}</span>
          <span className="tabular-nums">{cards.length}</span>
        </div>
      )}
      <SortableContext items={[...cards]} strategy={verticalListSortingStrategy}>
        <div className="space-y-6">
          {cards.map(id => (
            <DashboardCardSlot
              key={id}
              id={id}
              zone={zone}
              availableZones={availableZones}
              editMode={editMode}
              isDesktop={isDesktop}
              chartHeight={chartHeight}
              onMoveToZone={onMoveToZone}
              onChartHeightChange={onChartHeightChange}
              onHide={onHide}
              renderCard={renderCard}
            />
          ))}
          {editMode && cards.length === 0 && (
            <div className="flex min-h-16 items-center justify-center rounded-lg border border-dashed border-border/70 px-4 py-4 text-center text-xs text-muted-foreground">
              {t(`layout.emptyZone.${zone}`)}
            </div>
          )}
        </div>
      </SortableContext>
    </div>
  )
}
