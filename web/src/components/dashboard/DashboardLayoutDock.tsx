/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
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
  cloneDashboardLayout,
  DASHBOARD_LAYOUT_PRESETS,
  type DashboardCardId,
  type DashboardColumnMode,
  type DashboardLayout,
  type DashboardZoneId
} from "@/lib/dashboard-layout"
import { cn } from "@/lib/utils"
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Check,
  Columns2,
  Columns3,
  HardDrive,
  Layers,
  Plus,
  RotateCcw,
  Rows3,
  Server,
  Sparkles,
  X,
  type LucideIcon
} from "lucide-react"
import { useCallback } from "react"
import { useTranslation } from "react-i18next"

const CARD_ICONS: Record<DashboardCardId, LucideIcon> = {
  "speed-chart": Activity,
  instances: Server,
  "top-trackers": BarChart3,
  "needs-attention": AlertTriangle,
  storage: HardDrive,
  library: Layers,
}

function keyBelongsElsewhere(event: KeyboardEvent): boolean {
  const target = event.target instanceof Element ? event.target : null
  return event.defaultPrevented || event.isComposing || (target !== null && (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    (target instanceof HTMLElement && target.isContentEditable) ||
    target.closest("[role=\"dialog\"], [role=\"alertdialog\"], [role=\"menu\"], [role=\"combobox\"]") !== null
  ))
}

function PresetWireframe({ layout }: { layout: DashboardLayout }) {
  const renderStack = (cards: readonly DashboardCardId[], zone: DashboardZoneId) => {
    if (cards.length === 0) return null
    return (
      <div key={zone} className="flex min-w-0 flex-1 flex-col gap-0.5">
        {cards.map(id => (
          <span
            key={id}
            className={cn(
              "block w-full rounded-xs bg-foreground/25",
              id === "speed-chart" || id === "instances" ? "h-2.5" : "h-1.5"
            )}
          />
        ))}
      </div>
    )
  }

  return (
    <div aria-hidden="true" className="flex w-12 shrink-0 flex-col gap-0.5 rounded-sm border border-border/80 bg-muted/40 p-1">
      {layout.zones.top.length > 0 && (
        <div className="flex flex-col gap-0.5">
          {layout.zones.top.map(id => (
            <span key={id} className="block h-1.5 w-full rounded-xs bg-foreground/30" />
          ))}
        </div>
      )}
      {layout.columnMode === "1-col" ? (
        <div className="flex flex-col gap-0.5">
          {layout.zones.col1.map(id => (
            <span key={id} className="block h-2 w-full rounded-xs bg-foreground/25" />
          ))}
        </div>
      ) : layout.columnMode === "2-col" ? (
        <div className="grid gap-0.5" style={{ gridTemplateColumns: `${layout.splitPercent}fr ${100 - layout.splitPercent}fr` }}>
          {renderStack(layout.zones.col1, "col1")}
          {renderStack(layout.zones.col2, "col2")}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-0.5">
          {renderStack(layout.zones.col1, "col1")}
          {renderStack(layout.zones.col2, "col2")}
          {renderStack(layout.zones.col3, "col3")}
        </div>
      )}
      {layout.zones.bottom.length > 0 && (
        <div className="flex flex-col gap-0.5">
          {layout.zones.bottom.map(id => (
            <span key={id} className="block h-1.5 w-full rounded-xs bg-foreground/30" />
          ))}
        </div>
      )}
    </div>
  )
}

export interface DashboardLayoutDockProps {
  columnMode: DashboardColumnMode
  hiddenIds: DashboardCardId[]
  newIds: DashboardCardId[]
  placedCount: number
  isDesktop: boolean
  showCardShelf: boolean
  onToggleCardShelf: () => void
  onColumnModeChange: (mode: DashboardColumnMode) => void
  onSelectPreset: (layout: DashboardLayout) => void
  onAddCard: (id: DashboardCardId) => void
  onReset: () => void
  onCancel: () => void
  onSave: () => void
}

export function DashboardLayoutDock({
  columnMode,
  hiddenIds,
  newIds,
  placedCount,
  isDesktop,
  showCardShelf,
  onToggleCardShelf,
  onColumnModeChange,
  onSelectPreset,
  onAddCard,
  onReset,
  onCancel,
  onSave,
}: DashboardLayoutDockProps) {
  const { t } = useTranslation("dashboard")
  const newIdSet = new Set(newIds)

  const listenForEscape = useCallback(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !keyBelongsElsewhere(event)) {
        event.preventDefault()
        onCancel()
      }
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [onCancel])

  const columnOptions: ReadonlyArray<{ mode: DashboardColumnMode; icon: LucideIcon; label: string }> = [
    { mode: "1-col", icon: Rows3, label: t("layout.columns.one") },
    { mode: "2-col", icon: Columns2, label: t("layout.columns.two") },
    { mode: "3-col", icon: Columns3, label: t("layout.columns.three") },
  ]

  return (
    <div
      ref={listenForEscape}
      role="region"
      aria-label={t("layout.dockLabel")}
      className="fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-2xl flex-col gap-2 lg:bottom-[calc(1rem+env(safe-area-inset-bottom))]"
    >
      {showCardShelf && (
        <div className="rounded-xl border bg-background/95 p-3 shadow-lg backdrop-blur-md">
          <div className="mb-2 flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>{hiddenIds.length > 0 ? t("layout.shelfTitle") : t("layout.shelfAllPlaced")}</span>
            <button
              type="button"
              aria-label={t("layout.closeShelf")}
              onClick={onToggleCardShelf}
              className="rounded-sm p-1 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>
          {hiddenIds.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {hiddenIds.map(id => {
                const Icon = CARD_ICONS[id]
                const isNew = newIdSet.has(id)
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onAddCard(id)}
                    className="inline-flex items-center gap-1.5 rounded-md border bg-secondary/70 px-2.5 py-1.5 text-xs font-medium text-secondary-foreground transition-colors hover:bg-secondary"
                  >
                    <Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    <span>{t(`layout.cards.${id}`)}</span>
                    {isNew && <Badge variant="info" size="sm">{t("layout.newCard")}</Badge>}
                    <Plus className="size-3.5 text-primary" aria-hidden="true" />
                  </button>
                )
              })}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{t("layout.shelfEmptyHint")}</p>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2 rounded-2xl border bg-background/95 px-3 py-2 shadow-xl backdrop-blur-md">
        {placedCount === 0 && (
          <p role="status" className="text-xs text-warning">{t("layout.emptySaveHint")}</p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {isDesktop && (
            <Tabs
              value={columnMode}
              onValueChange={value => {
                if (value === "1-col" || value === "2-col" || value === "3-col") {
                  onColumnModeChange(value)
                }
              }}
            >
              <TabsList aria-label={t("layout.columnsLabel")} className="h-7">
                {columnOptions.map(({ mode, icon: Icon, label }) => (
                  <TabsTrigger key={mode} value={mode} className="gap-1 px-2 text-xs">
                    <Icon className="size-3.5" aria-hidden="true" />
                    <span>{label}</span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )}

          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="xs">
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  <span>{t("layout.presets.button")}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="center" className="w-72">
                <DropdownMenuLabel>{t("layout.presets.title")}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {DASHBOARD_LAYOUT_PRESETS.map(preset => (
                  <DropdownMenuItem
                    key={preset.id}
                    onClick={() => onSelectPreset(cloneDashboardLayout(preset.layout))}
                    className="flex items-center gap-3 py-2"
                  >
                    <PresetWireframe layout={preset.layout} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-medium">{t(`layout.presets.${preset.id}.title`)}</span>
                      <span className="block text-10 text-muted-foreground">{t(`layout.presets.${preset.id}.description`)}</span>
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            <Button
              type="button"
              variant={showCardShelf ? "secondary" : "ghost"}
              size="xs"
              onClick={onToggleCardShelf}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>{t("layout.cardsButton")}</span>
              {newIds.length > 0 ? (
                <Badge variant="info" size="sm">{newIds.length}</Badge>
              ) : hiddenIds.length > 0 ? (
                <Badge variant="secondary" size="sm">{hiddenIds.length}</Badge>
              ) : null}
            </Button>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button type="button" variant="ghost" size="icon" aria-label={t("layout.reset")} onClick={onReset} className="size-7">
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t("layout.reset")}</TooltipContent>
            </Tooltip>

            <Button type="button" variant="outline" size="xs" onClick={onCancel}>
              {t("layout.cancel")}
            </Button>

            <Button type="button" size="xs" disabled={placedCount === 0} onClick={onSave}>
              <Check className="size-3.5" aria-hidden="true" />
              <span>{t("layout.done")}</span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
