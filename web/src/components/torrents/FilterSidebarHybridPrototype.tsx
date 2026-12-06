/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/* eslint-disable */

import { useAdaptiveFilterData } from "@/components/torrents/FilterSidebarAdaptiveData"
import { AdaptiveCompactPanel } from "@/components/torrents/FilterSidebarAdaptivePanel"
import {
  baseTierForWidth,
  COMPACT_DEFAULT_WIDTH,
  DRAG_DEADZONE,
  dragReducer,
  FULL_THRESHOLD,
  KEY_STEP,
  LAPTOP_CONTAINER_BREAKPOINT,
  MAX_WIDTH,
  nextTierForWidth,
  tierLabel,
  type DockTier,
  type SnapIntent,
  type VariantStyle
} from "@/components/torrents/FilterSidebarDragState"
import { FilterSidebarFlyout, type FlyoutState } from "@/components/torrents/FilterSidebarFlyout"
import { FilterIconRail } from "@/components/torrents/FilterSidebarIconRail"
import { FilterSidebarMiniStrip } from "@/components/torrents/FilterSidebarMiniStrip"
import {
  FilterHeaderButton,
  publishHiddenFlyoutOpen,
  publishModeLabel,
  readStorage,
  SECTIONS,
  UNCAPPED,
  writeStorage,
  type HybridSidebarProps,
  type SectionKey
} from "@/components/torrents/FilterSidebarPrototypeShared"
import { usePersistedFilterSidebarState } from "@/hooks/usePersistedFilterSidebarState"
import { useTorrentListNarrowing } from "@/hooks/useTorrentListNarrowing"
import { cn } from "@/lib/utils"
import { PanelLeftClose, PanelLeftDashed, PanelLeftOpen } from "lucide-react"
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"

const CLOSED_FLYOUT: FlyoutState = { kind: "closed" }

export function HybridSidebar({
  instanceId,
  collapsed,
  defaultWidth,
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
  variantStyle,
}: HybridSidebarProps & { variantStyle: VariantStyle }) {
  const [, setCollapsed] = usePersistedFilterSidebarState(false)
  const { clear: clearNarrowing } = useTorrentListNarrowing(instanceId, ["sidebar"])

  const widthKey = `qui-prototype-filter-width-${variantStyle}`
  const iconsKey = `qui-prototype-filter-icons-${variantStyle}`
  const railWidth = variantStyle === "live-rail" ? 56 : 48
  const minDocked = variantStyle === "adaptive-tiers" ? 108 : 168
  const snapToIcons = variantStyle === "adaptive-tiers" ? 80 : 126
  const snapToHide = variantStyle === "adaptive-tiers" ? 32 : 44
  const railExpandThreshold = variantStyle === "adaptive-tiers" ? 84 : 112
  const railHideThreshold = 22

  const outerRef = useRef<HTMLDivElement>(null)
  const railRef = useRef<HTMLDivElement>(null)
  const flyoutRef = useRef<HTMLDivElement>(null)
  const returnFocusTo = useRef<HTMLElement | null>(null)
  const [containerWidth, setContainerWidth] = useState<number>(() => (typeof window !== "undefined" ? window.innerWidth : 1920))

  useEffect(() => {
    const parent = outerRef.current?.parentElement
    if (!parent) return
    const measure = () => setContainerWidth(Math.round(parent.getBoundingClientRect().width))
    const observer = new ResizeObserver(measure)
    observer.observe(parent)
    measure()
    return () => observer.disconnect()
  }, [])

  const maxDocked = Math.max(minDocked, Math.min(MAX_WIDTH, Math.round(containerWidth * 0.48)))
  const clampDocked = useCallback((value: number): number => {
    return Math.min(maxDocked, Math.max(minDocked, Math.round(value)))
  }, [maxDocked, minDocked])

  const [iconOnly, setIconOnlyState] = useState<boolean>(() => readStorage(sessionStorage, iconsKey) === "true")
  const [storedWidth, setStoredWidth] = useState<number | null>(() => {
    const parsed = Number(readStorage(localStorage, widthKey))
    return Number.isFinite(parsed) && parsed > 0 ? Math.min(MAX_WIDTH, Math.max(minDocked, Math.round(parsed))) : null
  })
  const [flyout, setFlyout] = useState<FlyoutState>(CLOSED_FLYOUT)
  const [pinning, setPinning] = useState(false)
  const [drag, dispatchDrag] = useReducer(dragReducer, { kind: "idle" })

  const adaptiveData = useAdaptiveFilterData({
    instanceId,
    filters,
    onFilterChange,
    torrentCounts,
    categorySizes,
    tagSizes,
    categories,
    tags,
    useSubcategories,
    supportsTrackerHealth,
    isStaleData,
  })

  const responsiveDefault = variantStyle === "live-rail" && containerWidth < LAPTOP_CONTAINER_BREAKPOINT
    ? COMPACT_DEFAULT_WIDTH
    : defaultWidth
  const width = clampDocked(storedWidth ?? responsiveDefault)
  const mode: "hidden" | "icons" | "docked" = collapsed ? "hidden" : iconOnly ? "icons" : "docked"

  const isResizing = drag.kind === "resizing"
  const activeTier: DockTier = isResizing ? drag.tier : baseTierForWidth(width, variantStyle)
  const snapIntent: SnapIntent = isResizing ? drag.snap : "none"
  const pullingOpen = isResizing && drag.from === "icons" && drag.snap === "expand"
  const effectiveFlyout: FlyoutState =
    (mode !== "hidden" && flyout.kind === "section") || (mode === "hidden" && flyout.kind === "hidden")
      ? flyout
      : CLOSED_FLYOUT

  const setIconOnly = useCallback((next: boolean) => {
    setIconOnlyState(next)
    writeStorage(sessionStorage, iconsKey, next ? "true" : "false")
  }, [iconsKey])

  const commitWidth = useCallback((next: number | null) => {
    setStoredWidth(next)
    writeStorage(localStorage, widthKey, next === null ? null : String(next))
  }, [widthKey])

  const dockMode = useCallback((target: "docked" | "icons", options?: { instant?: boolean; ensureFull?: boolean }) => {
    if (options?.instant) setPinning(true)
    setFlyout(CLOSED_FLYOUT)
    if (target === "docked" && options?.ensureFull && width < FULL_THRESHOLD) {
      commitWidth(defaultWidth)
    }
    setIconOnly(target === "icons")
    setCollapsed(false)
    if (options?.instant) {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        setPinning(false)
        outerRef.current?.querySelector<HTMLElement>("button")?.focus()
      }))
    }
  }, [commitWidth, defaultWidth, setCollapsed, setIconOnly, width])

  const hideSidebar = useCallback(() => {
    setFlyout(CLOSED_FLYOUT)
    setCollapsed(true)
    requestAnimationFrame(() => requestAnimationFrame(() => {
      document.querySelector<HTMLElement>("[data-filter-header-trigger]")?.focus()
    }))
  }, [setCollapsed])

  useEffect(() => {
    setFlyout(CLOSED_FLYOUT)
  }, [instanceId])

  useEffect(() => {
    publishHiddenFlyoutOpen(effectiveFlyout.kind === "hidden")
    return () => publishHiddenFlyoutOpen(false)
  }, [effectiveFlyout.kind])

  useEffect(() => {
    const base = mode === "hidden" ? "hidden" : mode === "icons" ? (variantStyle === "live-rail" ? "live rail" : "icon rail") : tierLabel(activeTier, variantStyle).toLowerCase()
    const suffix = effectiveFlyout.kind === "section" ? ` + ${effectiveFlyout.section}` : effectiveFlyout.kind === "hidden" ? " + flyout" : ""
    publishModeLabel(`${base}${suffix}`)
  }, [activeTier, effectiveFlyout, mode, variantStyle])

  useEffect(() => {
    const onHeaderToggle = (event: Event) => {
      if (!collapsed) return
      event.preventDefault()
      if (event instanceof CustomEvent && event.detail instanceof HTMLElement) {
        returnFocusTo.current = event.detail
      }
      setFlyout(current => (current.kind === "hidden" ? CLOSED_FLYOUT : { kind: "hidden" }))
    }
    window.addEventListener("qui-prototype-filter-toggle", onHeaderToggle)
    return () => window.removeEventListener("qui-prototype-filter-toggle", onHeaderToggle)
  }, [collapsed])

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || mode === "hidden") return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setFlyout(CLOSED_FLYOUT)
    const startWidth = mode === "icons" ? railWidth : width
    const initialTier = baseTierForWidth(mode === "icons" ? minDocked : startWidth, variantStyle)
    dispatchDrag({ type: "arm", from: mode, startX: event.clientX, startWidth, tier: initialTier })
  }

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.kind === "idle") return
    const dx = event.clientX - drag.startX
    if (drag.kind === "armed" && Math.abs(dx) < DRAG_DEADZONE) return
    const raw = drag.startWidth + dx

    if (drag.from === "docked") {
      const nextSnap: SnapIntent = raw < snapToHide ? "hide" : raw < snapToIcons ? "icons" : "none"
      const clamped = clampDocked(raw)
      const nextTier = nextTierForWidth(clamped, drag.tier, variantStyle)
      dispatchDrag({ type: "update", width: clamped, tier: nextTier, snap: nextSnap })
      return
    }

    if (raw < railHideThreshold) {
      dispatchDrag({ type: "update", width: railWidth, tier: drag.tier, snap: "hide" })
      return
    }
    if (raw >= railExpandThreshold) {
      const clamped = clampDocked(raw)
      const nextTier = nextTierForWidth(clamped, drag.tier, variantStyle)
      dispatchDrag({ type: "update", width: clamped, tier: nextTier, snap: "expand" })
      return
    }
    dispatchDrag({ type: "update", width: railWidth, tier: drag.tier, snap: "none" })
  }

  const endDrag = (cancelled: boolean) => {
    if (drag.kind === "idle") return
    const finalDrag = drag
    dispatchDrag({ type: "reset" })
    if (cancelled || finalDrag.kind !== "resizing") return

    if (finalDrag.snap === "hide") {
      hideSidebar()
      return
    }
    if (finalDrag.from === "docked") {
      if (finalDrag.snap === "icons") {
        setIconOnly(true)
        return
      }
      commitWidth(finalDrag.width)
      return
    }
    if (finalDrag.snap === "expand") {
      commitWidth(finalDrag.width)
      dockMode("docked", { instant: true })
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (mode === "icons") {
      if (event.key === "ArrowRight") {
        event.preventDefault()
        commitWidth(minDocked)
        dockMode("docked")
      } else if (event.key === "ArrowLeft") {
        event.preventDefault()
        hideSidebar()
      } else if (event.key === "Enter") {
        event.preventDefault()
        dockMode("docked")
      } else if (event.key === "End") {
        event.preventDefault()
        commitWidth(maxDocked)
        dockMode("docked")
      }
      return
    }
    if (event.key === "ArrowLeft") {
      if (width <= minDocked) setIconOnly(true)
      else commitWidth(clampDocked(width - KEY_STEP))
    } else if (event.key === "ArrowRight") {
      commitWidth(clampDocked(width + KEY_STEP))
    } else if (event.key === "Home") {
      setIconOnly(true)
    } else if (event.key === "End") {
      commitWidth(maxDocked)
    } else if (event.key === "Enter") {
      commitWidth(null)
    } else {
      return
    }
    event.preventDefault()
  }

  const totalActiveFilters = SECTIONS
    .filter(section => !section.visible || section.visible(filters))
    .reduce((sum, section) => sum + section.count(filters), 0)

  const liveDockedWidth = isResizing
    ? (drag.from === "icons" ? (drag.snap === "expand" ? drag.width : railWidth) : drag.width)
    : (mode === "hidden" ? 0 : mode === "icons" ? railWidth : width)

  const showDockedPanel = mode === "docked" || pullingOpen || (mode === "hidden" && !iconOnly)
  const flyoutLeft = mode === "hidden" ? 0 : mode === "icons" ? railWidth : 0
  const flyoutWidth = Math.min(maxDocked, Math.max(defaultWidth, width))

  const openSectionFlyout = useCallback((section: SectionKey, opener?: HTMLElement | null) => {
    if (opener) returnFocusTo.current = opener
    else if (document.activeElement instanceof HTMLElement) returnFocusTo.current = document.activeElement
    setFlyout(current => current.kind === "section" && current.section === section ? CLOSED_FLYOUT : { kind: "section", section })
  }, [])

  const dockedHeaderActions = useMemo(() => (
    <>
      <FilterHeaderButton label="Hide filters" onClick={hideSidebar}>
        <PanelLeftDashed className="size-4" />
      </FilterHeaderButton>
      <FilterHeaderButton
        label={variantStyle === "live-rail" ? "Collapse to live rail" : "Collapse to icons"}
        onClick={(event) => { if (event.detail <= 1) setIconOnly(true) }}
      >
        <PanelLeftClose className="size-4" />
      </FilterHeaderButton>
    </>
  ), [hideSidebar, setIconOnly, variantStyle])

  const miniHeaderActions = useMemo(() => (
    <>
      <FilterHeaderButton label="Expand filters" onClick={() => dockMode("docked", { ensureFull: true })}>
        <PanelLeftOpen className="size-3.5" />
      </FilterHeaderButton>
      <FilterHeaderButton label="Collapse to icons" onClick={() => setIconOnly(true)}>
        <PanelLeftClose className="size-3.5" />
      </FilterHeaderButton>
    </>
  ), [dockMode, setIconOnly])

  const showWidthBadge = isResizing && ((drag.from === "docked" && snapIntent === "none") || (drag.from === "icons" && snapIntent === "expand"))
  const snapBadgeText = snapIntent === "hide"
    ? "Release to hide"
    : snapIntent === "icons"
      ? (variantStyle === "live-rail" ? "Release for live rail" : "Release for icons")
      : null

  return (
    <>
      <div
        ref={outerRef}
        inert={mode === "hidden"}
        className={cn(
          "hidden md:flex shrink-0 h-full overflow-hidden transition-[flex-basis,width] duration-200 ease-out motion-reduce:transition-none",
          mode === "hidden" && "basis-0",
          (isResizing || pinning) && "transition-none"
        )}
        style={{ flexBasis: liveDockedWidth }}
        aria-hidden={mode === "hidden"}
      >
        <div
          className={cn(
            "h-full overflow-hidden border-r bg-muted/10 transition-[opacity,width] duration-200 ease-out motion-reduce:transition-none",
            mode === "hidden" ? "pointer-events-none opacity-0" : "opacity-100",
            (isResizing || pinning) && "transition-[opacity] duration-150",
            snapIntent === "icons" && "opacity-45",
            snapIntent === "hide" && "opacity-20"
          )}
          style={{ width: liveDockedWidth || (iconOnly ? railWidth : width) }}
        >
          {showDockedPanel ? (
            activeTier === "full" ? (
              renderSidebar({ className: `${UNCAPPED} border-r-0! bg-transparent!`, headerActions: dockedHeaderActions })
            ) : activeTier === "mini" ? (
              <FilterSidebarMiniStrip
                filters={filters}
                onFilterChange={onFilterChange}
                torrentCounts={torrentCounts}
                headerActions={miniHeaderActions}
                onOpenSectionFlyout={openSectionFlyout}
              />
            ) : (
              <AdaptiveCompactPanel
                layout={variantStyle === "adaptive-tiers" ? "grid-compact" : "list-compact"}
                data={adaptiveData}
                isStaleData={isStaleData}
                headerActions={dockedHeaderActions}
                onClearAll={() => clearNarrowing(["sidebar"])}
                onOpenSectionFlyout={openSectionFlyout}
              />
            )
          ) : (
            <FilterIconRail
              railRef={railRef}
              live={variantStyle === "live-rail"}
              filters={filters}
              data={adaptiveData}
              isStaleData={isStaleData}
              openSection={effectiveFlyout.kind === "section" ? effectiveFlyout.section : null}
              totalActiveFilters={totalActiveFilters}
              onExpand={() => dockMode("docked")}
              onHide={hideSidebar}
              onClearAll={() => clearNarrowing(["sidebar"])}
              onToggleSection={openSectionFlyout}
            />
          )}
        </div>
      </div>

      {mode !== "hidden" && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize filter sidebar"
          aria-valuenow={liveDockedWidth}
          aria-valuemin={railWidth}
          aria-valuemax={maxDocked}
          tabIndex={0}
          className="group relative z-20 hidden h-full w-0 shrink-0 cursor-col-resize touch-none select-none outline-none md:block"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={() => endDrag(false)}
          onPointerCancel={() => endDrag(true)}
          onDoubleClick={() => {
            if (mode === "icons") dockMode("docked")
            else commitWidth(null)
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
              {liveDockedWidth} px · {tierLabel(activeTier, variantStyle)}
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
        flyoutRef={flyoutRef}
        railRef={railRef}
        returnFocusTo={returnFocusTo}
        focusedSection={variantStyle === "live-rail"}
        fromHidden={mode === "hidden"}
        left={flyoutLeft}
        width={flyoutWidth}
        filters={filters}
        renderSidebar={renderSidebar}
        onClose={() => setFlyout(CLOSED_FLYOUT)}
        onClearSection={adaptiveData.clearSection}
        onDockIcons={() => dockMode("icons")}
        onPinFull={() => dockMode("docked", { instant: true, ensureFull: mode !== "hidden" })}
      />
    </>
  )
}
