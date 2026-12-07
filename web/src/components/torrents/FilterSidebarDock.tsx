/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useElementWidth } from "@/hooks/useElementWidth"
import {
  usePersistedFilterSidebarRail,
  usePersistedFilterSidebarState,
  usePersistedFilterSidebarWidth
} from "@/hooks/usePersistedFilterSidebarState"
import { getDisplayProfiles, useClientSettingsSettled, useDisplayProfiles } from "@/lib/client-settings"
import { EMPTY_SIDEBAR_FILTERS } from "@/lib/filter-views"
import {
  baseTierForWidth,
  clampFilterSidebarWidth,
  defaultFilterSidebarWidth,
  FILTER_SIDEBAR_DRAG_DEADZONE,
  FILTER_SIDEBAR_FULL_THRESHOLD,
  FILTER_SIDEBAR_KEY_STEP,
  FILTER_SIDEBAR_MAX_WIDTH,
  FILTER_SIDEBAR_MIN_WIDTH,
  FILTER_SIDEBAR_RAIL_EXPAND_THRESHOLD,
  FILTER_SIDEBAR_RAIL_HIDE_THRESHOLD,
  FILTER_SIDEBAR_RAIL_WIDTH,
  FILTER_SIDEBAR_SNAP_TO_HIDE,
  FILTER_SIDEBAR_SNAP_TO_RAIL,
  filterSidebarDragReducer,
  nextTierForWidth,
  registerHiddenFilterFlyoutHandler,
  resolveFilterSidebarMode,
  setHiddenFilterFlyoutOpen,
  type FilterSidebarDockTier,
  type FilterSidebarDragState,
  type FilterSidebarSectionKey,
  type FilterSidebarSnapIntent
} from "@/lib/filter-sidebar"
import { cn } from "@/lib/utils"
import type { Category, TorrentFilters } from "@/types"
import { PanelLeftClose, PanelLeftDashed } from "lucide-react"
import {
  useCallback,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode
} from "react"
import { useTranslation } from "react-i18next"
import { AdaptiveFilterSurface } from "./filter-sidebar/AdaptiveFilterSurface"
import { FilterHeaderButton } from "./filter-sidebar/FilterHeaderButton"
import { FilterSidebarFlyout } from "./filter-sidebar/FilterSidebarFlyout"
import type { FilterSidebarFlyoutState, RenderSidebarOptions } from "./filter-sidebar/metadata"

const CLOSED_FLYOUT: FilterSidebarFlyoutState = { kind: "closed" }
const IDLE_DRAG: FilterSidebarDragState = { kind: "idle" }
const FALLBACK_CONTAINER_WIDTH = 1920

export interface FilterSidebarDockProps {
  instanceId: number
  instanceIds?: number[]
  readOnly?: boolean
  viewMode: string
  filters: TorrentFilters
  onFilterChange: (filters: TorrentFilters) => void
  torrentCounts?: Record<string, number>
  categorySizes?: Record<string, number>
  tagSizes?: Record<string, number>
  categories?: Record<string, Category>
  tags?: string[]
  useSubcategories?: boolean
  supportsTrackerHealth?: boolean
  isStaleData?: boolean
  renderSidebar: (options?: RenderSidebarOptions) => ReactNode
}

export function FilterSidebarDock({
  instanceId,
  instanceIds,
  readOnly = false,
  viewMode,
  filters,
  onFilterChange,
  torrentCounts,
  categorySizes,
  tagSizes,
  categories,
  tags,
  useSubcategories,
  supportsTrackerHealth,
  isStaleData = false,
  renderSidebar,
}: FilterSidebarDockProps) {
  const { t } = useTranslation("torrents")
  const { t: tCommon } = useTranslation("common")
  const [collapsed, setCollapsed] = usePersistedFilterSidebarState(false)
  const [rail, setRail] = usePersistedFilterSidebarRail()
  const [storedWidth, setStoredWidth] = usePersistedFilterSidebarWidth()
  const settingsSettled = useClientSettingsSettled()
  const { active: activeProfile } = useDisplayProfiles()

  const outerNodeRef = useRef<HTMLDivElement | null>(null)
  const railRef = useRef<HTMLDivElement | null>(null)
  const returnFocusTo = useRef<HTMLElement | null>(null)
  const [parentElement, setParentElement] = useState<HTMLElement | null>(null)
  const containerWidth = useElementWidth(parentElement, FALLBACK_CONTAINER_WIDTH)

  const defaultWidth = defaultFilterSidebarWidth(viewMode)
  const maxDocked = Math.max(FILTER_SIDEBAR_MIN_WIDTH, Math.min(FILTER_SIDEBAR_MAX_WIDTH, Math.round(containerWidth * 0.48)))
  const clampDocked = useCallback((value: number): number => {
    return clampFilterSidebarWidth(value, maxDocked)
  }, [maxDocked])

  const [flyout, setFlyout] = useState<FilterSidebarFlyoutState>(CLOSED_FLYOUT)
  const [pinning, setPinning] = useState(false)
  const [drag, dispatchDrag] = useReducer(filterSidebarDragReducer, IDLE_DRAG)

  const clearAllFilters = useCallback(() => {
    if (isStaleData) return
    onFilterChange(EMPTY_SIDEBAR_FILTERS)
  }, [isStaleData, onFilterChange])

  const clearSection = useCallback((section: FilterSidebarSectionKey) => {
    if (isStaleData) return
    if (section === "status") onFilterChange({ ...filters, status: [], excludeStatus: [] })
    else if (section === "categories") {
      onFilterChange({
        ...filters,
        categories: [],
        excludeCategories: [],
        expandedCategories: undefined,
        expandedExcludeCategories: undefined,
      })
    } else if (section === "tags") onFilterChange({ ...filters, tags: [], excludeTags: [] })
    else if (section === "trackers") onFilterChange({ ...filters, trackers: [], excludeTrackers: [] })
    else if (section === "custom") onFilterChange({ ...filters, expr: undefined })
  }, [filters, isStaleData, onFilterChange])

  const width = clampDocked(storedWidth ?? defaultWidth)
  const mode = resolveFilterSidebarMode({ collapsed, rail, width, defaultWidth })

  const activeDrag = drag.kind !== "idle" && drag.profileId === activeProfile.id ? drag : IDLE_DRAG
  const isResizing = activeDrag.kind === "resizing"
  const activeTier: FilterSidebarDockTier = isResizing ? activeDrag.tier : baseTierForWidth(width)
  const snapIntent: FilterSidebarSnapIntent = isResizing ? activeDrag.snap : "none"
  const pullingOpen = isResizing && activeDrag.from === "rail" && activeDrag.snap === "expand"

  const effectiveFlyout: FilterSidebarFlyoutState =
    flyout.kind !== "closed" &&
    flyout.instanceId === instanceId &&
    ((mode !== "hidden" && flyout.kind === "section") || (mode === "hidden" && flyout.kind === "hidden"))
      ? flyout
      : CLOSED_FLYOUT
  const hiddenFlyoutIsOpen = effectiveFlyout.kind === "hidden"

  const handleHiddenToggleRef = useRef<(opener: HTMLElement | null) => void>(() => {})
  handleHiddenToggleRef.current = (opener: HTMLElement | null) => {
    if (!collapsed) return
    if (opener) returnFocusTo.current = opener
    setFlyout((current) => (
      current.kind === "hidden" && current.instanceId === instanceId
        ? CLOSED_FLYOUT
        : { kind: "hidden", instanceId }
    ))
  }

  const outerMountRef = useCallback((node: HTMLDivElement | null) => {
    outerNodeRef.current = node
    setParentElement(node?.parentElement ?? null)
    if (!node) return
    const unregister = registerHiddenFilterFlyoutHandler((opener) => handleHiddenToggleRef.current(opener))
    return () => {
      unregister()
      setHiddenFilterFlyoutOpen(false)
    }
  }, [])

  const syncHiddenFlyoutRef = useCallback((node: HTMLDivElement | null) => {
    if (node) setHiddenFilterFlyoutOpen(hiddenFlyoutIsOpen)
  }, [hiddenFlyoutIsOpen])

  const dockMode = useCallback((target: "docked" | "rail", options?: { instant?: boolean; ensureFull?: boolean }) => {
    if (!settingsSettled) return
    if (options?.instant) setPinning(true)
    setFlyout(CLOSED_FLYOUT)
    if (target === "docked" && options?.ensureFull && width < FILTER_SIDEBAR_FULL_THRESHOLD) {
      setStoredWidth(defaultWidth)
    }
    setRail(target === "rail")
    setCollapsed(false)
    if (options?.instant) {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        setPinning(false)
        outerNodeRef.current?.querySelector<HTMLElement>("button")?.focus()
      }))
    }
  }, [defaultWidth, setCollapsed, setRail, setStoredWidth, settingsSettled, width])

  const hideSidebar = useCallback(() => {
    if (!settingsSettled) return
    setFlyout(CLOSED_FLYOUT)
    setCollapsed(true)
    requestAnimationFrame(() => requestAnimationFrame(() => {
      document.querySelector<HTMLElement>("[data-filter-header-trigger]")?.focus()
    }))
  }, [setCollapsed, settingsSettled])

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!settingsSettled || event.button !== 0 || mode === "hidden") return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setFlyout(CLOSED_FLYOUT)
    const from = mode === "rail" ? "rail" : "docked"
    const startWidth = from === "rail" ? FILTER_SIDEBAR_RAIL_WIDTH : width
    const initialTier = baseTierForWidth(from === "rail" ? FILTER_SIDEBAR_MIN_WIDTH : startWidth)
    dispatchDrag({ type: "arm", from, startX: event.clientX, startWidth, tier: initialTier, profileId: getDisplayProfiles().active.id })
  }

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.kind === "idle") return
    if (drag.profileId !== getDisplayProfiles().active.id) {
      dispatchDrag({ type: "reset" })
      return
    }
    const dx = event.clientX - drag.startX
    if (drag.kind === "armed" && Math.abs(dx) < FILTER_SIDEBAR_DRAG_DEADZONE) return
    const raw = drag.startWidth + dx

    if (drag.from === "docked") {
      const nextSnap: FilterSidebarSnapIntent =
        raw < FILTER_SIDEBAR_SNAP_TO_HIDE
          ? "hide"
          : raw < FILTER_SIDEBAR_SNAP_TO_RAIL
            ? "rail"
            : "none"
      const clamped = clampDocked(raw)
      const nextTier = nextTierForWidth(clamped, drag.tier)
      dispatchDrag({ type: "update", width: clamped, tier: nextTier, snap: nextSnap })
      return
    }

    if (raw < FILTER_SIDEBAR_RAIL_HIDE_THRESHOLD) {
      dispatchDrag({ type: "update", width: FILTER_SIDEBAR_RAIL_WIDTH, tier: drag.tier, snap: "hide" })
      return
    }
    if (raw >= FILTER_SIDEBAR_RAIL_EXPAND_THRESHOLD) {
      const clamped = clampDocked(raw)
      const nextTier = nextTierForWidth(clamped, drag.tier)
      dispatchDrag({ type: "update", width: clamped, tier: nextTier, snap: "expand" })
      return
    }
    dispatchDrag({ type: "update", width: FILTER_SIDEBAR_RAIL_WIDTH, tier: drag.tier, snap: "none" })
  }

  const endDrag = (cancelled: boolean) => {
    if (drag.kind === "idle") return
    const finalDrag = drag
    dispatchDrag({ type: "reset" })
    if (cancelled || finalDrag.kind !== "resizing" || finalDrag.profileId !== getDisplayProfiles().active.id) return

    if (finalDrag.snap === "hide") {
      hideSidebar()
      return
    }
    if (finalDrag.from === "docked") {
      if (finalDrag.snap === "rail") {
        setRail(true)
        return
      }
      setStoredWidth(finalDrag.width)
      return
    }
    if (finalDrag.snap === "expand") {
      setStoredWidth(finalDrag.width)
      dockMode("docked", { instant: true })
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!settingsSettled) return
    if (mode === "rail") {
      if (event.key === "ArrowRight") {
        event.preventDefault()
        setStoredWidth(FILTER_SIDEBAR_MIN_WIDTH)
        dockMode("docked")
      } else if (event.key === "ArrowLeft") {
        event.preventDefault()
        hideSidebar()
      } else if (event.key === "Enter") {
        event.preventDefault()
        dockMode("docked")
      } else if (event.key === "End") {
        event.preventDefault()
        setStoredWidth(maxDocked)
        dockMode("docked")
      }
      return
    }
    if (event.key === "ArrowLeft") {
      if (width <= FILTER_SIDEBAR_MIN_WIDTH) setRail(true)
      else setStoredWidth(clampDocked(width - FILTER_SIDEBAR_KEY_STEP))
    } else if (event.key === "ArrowRight") {
      setStoredWidth(clampDocked(width + FILTER_SIDEBAR_KEY_STEP))
    } else if (event.key === "Home") {
      setRail(true)
    } else if (event.key === "End") {
      setStoredWidth(maxDocked)
    } else if (event.key === "Enter") {
      setStoredWidth(null)
    } else {
      return
    }
    event.preventDefault()
  }

  const liveDockedWidth = isResizing
    ? (activeDrag.from === "rail" ? (activeDrag.snap === "expand" ? activeDrag.width : FILTER_SIDEBAR_RAIL_WIDTH) : activeDrag.width)
    : (mode === "hidden" ? 0 : mode === "rail" ? FILTER_SIDEBAR_RAIL_WIDTH : width)

  const showDockedPanel = mode === "full" || mode === "compact" || pullingOpen || (mode === "hidden" && !rail)
  const flyoutLeft = mode === "hidden" ? 0 : mode === "rail" ? FILTER_SIDEBAR_RAIL_WIDTH : 0
  const flyoutWidth = Math.min(maxDocked, Math.max(defaultWidth, width))

  const openSectionFlyout = useCallback((section: FilterSidebarSectionKey, opener?: HTMLElement | null) => {
    if (opener) returnFocusTo.current = opener
    else if (document.activeElement instanceof HTMLElement) returnFocusTo.current = document.activeElement
    setFlyout((current) => (
      current.kind === "section" && current.section === section && current.instanceId === instanceId
        ? CLOSED_FLYOUT
        : { kind: "section", section, instanceId }
    ))
  }, [instanceId])

  const dockedHeaderActions = useMemo(() => (
    <>
      <FilterHeaderButton
        label={tCommon("header.hideFilters")}
        disabled={!settingsSettled}
        onClick={hideSidebar}
      >
        <PanelLeftDashed className="size-4" />
      </FilterHeaderButton>
      <FilterHeaderButton
        label={t("filterSidebar.adaptive.collapseToLiveRail")}
        disabled={!settingsSettled}
        onClick={(event) => { if (event.detail <= 1) setRail(true) }}
      >
        <PanelLeftClose className="size-4" />
      </FilterHeaderButton>
    </>
  ), [hideSidebar, setRail, settingsSettled, t, tCommon])

  const showWidthBadge = isResizing && ((activeDrag.from === "docked" && snapIntent === "none") || (activeDrag.from === "rail" && snapIntent === "expand"))
  const tierName = activeTier === "full"
    ? t("filterSidebar.adaptive.tierFull")
    : t("filterSidebar.adaptive.tierCompact")
  const snapBadgeText = snapIntent === "hide"
    ? t("filterSidebar.adaptive.releaseToHide")
    : snapIntent === "rail"
      ? t("filterSidebar.adaptive.releaseForLiveRail")
      : null

  return (
    <>
      <div
        ref={outerMountRef}
        inert={mode === "hidden"}
        className={cn(
          "hidden md:flex shrink-0 h-full overflow-hidden transition-all duration-200 ease-out motion-reduce:transition-none",
          mode === "hidden" && "basis-0",
          (isResizing || pinning) && "transition-none"
        )}
        style={{ flexBasis: liveDockedWidth }}
        aria-hidden={mode === "hidden"}
      >
        <div
          ref={syncHiddenFlyoutRef}
          className={cn(
            "h-full overflow-hidden border-r bg-muted/10 transition-all duration-200 ease-out motion-reduce:transition-none",
            mode === "hidden" ? "pointer-events-none opacity-0" : "opacity-100",
            (isResizing || pinning) && "transition-opacity duration-150",
            snapIntent === "rail" && "opacity-45",
            snapIntent === "hide" && "opacity-20"
          )}
          style={{ width: liveDockedWidth || (rail ? FILTER_SIDEBAR_RAIL_WIDTH : width) }}
        >
          {showDockedPanel && activeTier === "full" ? (
            renderSidebar({ embedded: true, headerActions: dockedHeaderActions })
          ) : (
            <AdaptiveFilterSurface
              variant={showDockedPanel ? "compact" : "rail"}
              instanceId={instanceId}
              instanceIds={instanceIds}
              readOnly={readOnly}
              filters={filters}
              onFilterChange={onFilterChange}
              torrentCounts={torrentCounts}
              categorySizes={categorySizes}
              tagSizes={tagSizes}
              categories={categories}
              tags={tags}
              useSubcategories={useSubcategories}
              supportsTrackerHealth={supportsTrackerHealth}
              isStaleData={isStaleData}
              headerActions={dockedHeaderActions}
              railRef={railRef}
              settingsSettled={settingsSettled}
              openSection={effectiveFlyout.kind === "section" ? effectiveFlyout.section : null}
              onExpand={() => dockMode("docked")}
              onHide={hideSidebar}
              onClearAll={clearAllFilters}
              onClearSection={clearSection}
              onToggleSection={openSectionFlyout}
            />
          )}
        </div>
      </div>

      {mode !== "hidden" && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("filterSidebar.adaptive.resizeSidebar")}
          aria-valuenow={liveDockedWidth}
          aria-valuemin={FILTER_SIDEBAR_RAIL_WIDTH}
          aria-valuemax={maxDocked}
          tabIndex={settingsSettled ? 0 : -1}
          aria-disabled={!settingsSettled || undefined}
          className={cn(
            "group relative z-20 hidden h-full w-0 shrink-0 touch-none select-none outline-none md:block",
            settingsSettled ? "cursor-col-resize" : "pointer-events-none"
          )}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={() => endDrag(false)}
          onPointerCancel={() => endDrag(true)}
          onDoubleClick={() => {
            if (!settingsSettled) return
            if (mode === "rail") dockMode("docked")
            else setStoredWidth(null)
          }}
          onKeyDown={handleKeyDown}
        >
          <div className="absolute inset-y-0 -left-1.5 w-3" />
          <div
            className={cn(
              "absolute inset-y-0 -left-px w-0.5 transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary",
              isResizing && "bg-primary"
            )}
          />
          {showWidthBadge && (
            <span className="absolute left-2 top-2 whitespace-nowrap rounded bg-foreground px-1.5 py-0.5 text-xs font-medium text-background shadow">
              {t("filterSidebar.adaptive.widthBadge", { width: liveDockedWidth, tier: tierName })}
            </span>
          )}
          {isResizing && snapBadgeText && (
            <span className="absolute left-2 top-2 whitespace-nowrap rounded bg-foreground px-1.5 py-0.5 text-xs font-medium text-background shadow">
              {snapBadgeText}
            </span>
          )}
        </div>
      )}

      <FilterSidebarFlyout
        flyout={effectiveFlyout}
        railRef={railRef}
        returnFocusTo={returnFocusTo}
        fromHidden={mode === "hidden"}
        settingsSettled={settingsSettled}
        left={flyoutLeft}
        width={flyoutWidth}
        filters={filters}
        renderSidebar={renderSidebar}
        onClose={() => setFlyout(CLOSED_FLYOUT)}
        onClearSection={clearSection}
        onDockRail={() => dockMode("rail")}
        onPinFull={() => dockMode("docked", { instant: true, ensureFull: mode !== "hidden" })}
      />
    </>
  )
}
