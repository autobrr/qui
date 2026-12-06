/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/* eslint-disable */

import { AdaptiveCompactPanel } from "@/components/torrents/FilterSidebarAdaptivePanel"
import { FilterSidebarFlyout, type FlyoutState } from "@/components/torrents/FilterSidebarFlyout"
import { FilterIconRail } from "@/components/torrents/FilterSidebarIconRail"
import { FilterSidebarMiniStrip } from "@/components/torrents/FilterSidebarMiniStrip"
import {
  FilterHeaderButton,
  ONLY_SECTION_CSS,
  publishModeLabel,
  readStorage,
  revealSection,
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
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"

const MAX_WIDTH = 480
const FULL_THRESHOLD = 240
const MINI_THRESHOLD = 165
const KEY_STEP = 16

type VariantStyle = "adaptive-tiers" | "live-rail"
type DockTier = "full" | "compact" | "mini"
type SnapIntent = "none" | "icons" | "hide" | "expand"

interface DragSession {
  from: "docked" | "icons"
  startX: number
  startWidth: number
  width: number
  snap: SnapIntent
  tier: DockTier
}

const CLOSED_FLYOUT: FlyoutState = { kind: "closed" }

function tierForWidth(width: number, style: VariantStyle): DockTier {
  if (width >= FULL_THRESHOLD) return "full"
  if (style === "adaptive-tiers" && width < MINI_THRESHOLD) return "mini"
  return "compact"
}

function tierLabel(tier: DockTier, style: VariantStyle): string {
  if (tier === "full") return "Full"
  if (tier === "mini") return "Mini strip"
  return style === "adaptive-tiers" ? "Compact" : "Smart compact"
}

export function HybridSidebar({
  instanceId,
  collapsed,
  defaultWidth,
  filters,
  onFilterChange,
  torrentCounts,
  categories,
  tags,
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

  const clampDocked = useCallback((value: number): number => {
    const max = Math.max(minDocked, Math.min(MAX_WIDTH, Math.round(window.innerWidth / 2)))
    return Math.min(max, Math.max(minDocked, Math.round(value)))
  }, [minDocked])

  const [iconOnly, setIconOnlyState] = useState<boolean>(() => readStorage(sessionStorage, iconsKey) === "true")
  const [storedWidth, setStoredWidth] = useState<number | null>(() => {
    const parsed = Number(readStorage(localStorage, widthKey))
    return Number.isFinite(parsed) && parsed > 0 ? clampDocked(parsed) : null
  })
  const [flyout, setFlyout] = useState<FlyoutState>(CLOSED_FLYOUT)
  const [pinning, setPinning] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [snapIntent, setSnapIntent] = useState<SnapIntent>("none")
  const [dragTier, setDragTier] = useState<DockTier | null>(null)
  const [pullingOpen, setPullingOpen] = useState(false)

  const outerRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const labelRef = useRef<HTMLSpanElement>(null)
  const flyoutRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<DragSession | null>(null)

  const width = storedWidth ?? defaultWidth
  const mode: "hidden" | "icons" | "docked" = collapsed ? "hidden" : iconOnly ? "icons" : "docked"
  const activeTier: DockTier = dragTier ?? tierForWidth(width, variantStyle)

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

  const paintWidth = useCallback((next: number, badge?: string) => {
    if (outerRef.current) outerRef.current.style.flexBasis = `${next}px`
    if (innerRef.current) innerRef.current.style.width = `${next}px`
    if (labelRef.current && badge !== undefined) labelRef.current.textContent = badge
  }, [])

  const dockMode = useCallback((target: "docked" | "icons", options?: { instant?: boolean; ensureFull?: boolean }) => {
    if (options?.instant) setPinning(true)
    setFlyout(CLOSED_FLYOUT)
    if (target === "docked" && options?.ensureFull && width < FULL_THRESHOLD) {
      commitWidth(defaultWidth)
    }
    setIconOnly(target === "icons")
    setCollapsed(false)
    if (options?.instant) {
      requestAnimationFrame(() => requestAnimationFrame(() => setPinning(false)))
    }
  }, [commitWidth, defaultWidth, setCollapsed, setIconOnly, width])

  const hideSidebar = useCallback(() => {
    setFlyout(CLOSED_FLYOUT)
    setCollapsed(true)
  }, [setCollapsed])

  useEffect(() => {
    const base = mode === "hidden" ? "hidden" : mode === "icons" ? (variantStyle === "live-rail" ? "live rail" : "icon rail") : tierLabel(activeTier, variantStyle).toLowerCase()
    const suffix = effectiveFlyout.kind === "section" ? ` + ${effectiveFlyout.section}` : effectiveFlyout.kind === "hidden" ? " + flyout" : ""
    publishModeLabel(`${base}${suffix}`)
  }, [activeTier, effectiveFlyout, mode, variantStyle])

  useEffect(() => {
    const onHeaderToggle = (event: Event) => {
      if (!collapsed) return
      event.preventDefault()
      setFlyout(current => (current.kind === "hidden" ? CLOSED_FLYOUT : { kind: "hidden" }))
    }
    window.addEventListener("qui-prototype-filter-toggle", onHeaderToggle)
    return () => window.removeEventListener("qui-prototype-filter-toggle", onHeaderToggle)
  }, [collapsed])

  useEffect(() => {
    if (effectiveFlyout.kind !== "section") return
    const frame = requestAnimationFrame(() => {
      revealSection(flyoutRef.current, effectiveFlyout.section, variantStyle === "adaptive-tiers")
    })
    return () => cancelAnimationFrame(frame)
  }, [effectiveFlyout, variantStyle])

  useEffect(() => {
    if (effectiveFlyout.kind === "closed") return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return
      if (document.querySelector("[data-radix-popper-content-wrapper], [role=\"dialog\"]")) return
      event.stopPropagation()
      setFlyout(CLOSED_FLYOUT)
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [effectiveFlyout.kind])

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || mode === "hidden") return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setFlyout(CLOSED_FLYOUT)
    const startWidth = mode === "icons" ? railWidth : width
    const initialTier = tierForWidth(mode === "icons" ? minDocked : startWidth, variantStyle)
    dragRef.current = { from: mode, startX: event.clientX, startWidth, width: mode === "icons" ? minDocked : startWidth, snap: "none", tier: initialTier }
    paintWidth(startWidth, `${startWidth} px · ${tierLabel(initialTier, variantStyle)}`)
    setDragging(true)
    setSnapIntent("none")
    setDragTier(mode === "docked" ? initialTier : null)
    setPullingOpen(false)
  }

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag) return
    const raw = drag.startWidth + event.clientX - drag.startX

    if (drag.from === "docked") {
      const nextSnap: SnapIntent = raw < snapToHide ? "hide" : raw < snapToIcons ? "icons" : "none"
      const clamped = clampDocked(raw)
      const nextTier = tierForWidth(clamped, variantStyle)
      drag.width = clamped
      paintWidth(clamped, `${clamped} px · ${tierLabel(nextTier, variantStyle)}`)
      if (nextTier !== drag.tier) {
        drag.tier = nextTier
        setDragTier(nextTier)
      }
      if (nextSnap !== drag.snap) {
        drag.snap = nextSnap
        setSnapIntent(nextSnap)
      }
      return
    }

    if (raw < railHideThreshold) {
      paintWidth(railWidth)
      if (drag.snap !== "hide") {
        drag.snap = "hide"
        setSnapIntent("hide")
        setPullingOpen(false)
        setDragTier(null)
      }
      return
    }

    if (raw >= railExpandThreshold) {
      const clamped = clampDocked(raw)
      const nextTier = tierForWidth(clamped, variantStyle)
      drag.width = clamped
      paintWidth(clamped, `${clamped} px · ${tierLabel(nextTier, variantStyle)}`)
      if (nextTier !== drag.tier) {
        drag.tier = nextTier
        setDragTier(nextTier)
      }
      if (drag.snap !== "expand") {
        drag.snap = "expand"
        setSnapIntent("expand")
        setPullingOpen(true)
      }
      return
    }

    paintWidth(railWidth)
    if (drag.snap !== "none") {
      drag.snap = "none"
      setSnapIntent("none")
      setPullingOpen(false)
      setDragTier(null)
    }
  }

  const endDrag = (cancelled: boolean) => {
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    setDragging(false)
    setSnapIntent("none")
    setDragTier(null)
    setPullingOpen(false)

    if (cancelled) {
      paintWidth(drag.startWidth)
      return
    }
    if (drag.snap === "hide") {
      paintWidth(drag.startWidth)
      hideSidebar()
      return
    }
    if (drag.from === "docked") {
      if (drag.snap === "icons") {
        paintWidth(railWidth)
        setIconOnly(true)
        return
      }
      commitWidth(drag.width)
      return
    }
    if (drag.snap === "expand") {
      commitWidth(drag.width)
      dockMode("docked", { instant: true })
      return
    }
    paintWidth(railWidth)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (mode === "icons") {
      if (event.key === "ArrowRight" || event.key === "Enter") {
        event.preventDefault()
        dockMode("docked")
      }
      return
    }
    if (event.key === "ArrowLeft") commitWidth(clampDocked(width - KEY_STEP))
    else if (event.key === "ArrowRight") commitWidth(clampDocked(width + KEY_STEP))
    else if (event.key === "Home") commitWidth(minDocked)
    else if (event.key === "Enter") commitWidth(null)
    else return
    event.preventDefault()
  }

  const visibleSections = SECTIONS.filter(section => !section.visible || section.visible(filters))
  const totalActiveFilters = visibleSections.reduce((sum, section) => sum + section.count(filters), 0)
  const dockedWidth = mode === "hidden" ? 0 : mode === "icons" ? (pullingOpen ? width : railWidth) : width
  const showDockedPanel = mode === "docked" || pullingOpen
  const flyoutLeft = mode === "hidden" ? 0 : dockedWidth
  const flyoutWidth = Math.max(defaultWidth, width)

  const dockedHeaderActions = (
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
  )

  const miniHeaderActions = (
    <>
      <FilterHeaderButton label="Expand filters" onClick={() => dockMode("docked", { ensureFull: true })}>
        <PanelLeftOpen className="size-3.5" />
      </FilterHeaderButton>
      <FilterHeaderButton label="Collapse to icons" onClick={() => setIconOnly(true)}>
        <PanelLeftClose className="size-3.5" />
      </FilterHeaderButton>
    </>
  )

  const openSectionFlyout = (section: SectionKey) => {
    setFlyout(current => current.kind === "section" && current.section === section ? CLOSED_FLYOUT : { kind: "section", section })
  }

  const showWidthBadge = dragging && ((mode === "docked" && snapIntent === "none") || (mode === "icons" && snapIntent === "expand"))
  const snapBadgeText = snapIntent === "hide"
    ? "Release to hide"
    : snapIntent === "icons"
      ? (variantStyle === "live-rail" ? "Release for live rail" : "Release for icons")
      : null

  return (
    <>
      <style>{ONLY_SECTION_CSS}</style>

      <div
        ref={outerRef}
        className={cn(
          "hidden md:flex shrink-0 h-full overflow-hidden transition-[flex-basis,width] duration-200 ease-out motion-reduce:transition-none",
          mode === "hidden" && "basis-0",
          (dragging || pinning) && "transition-none"
        )}
        style={{ flexBasis: dockedWidth }}
        aria-hidden={mode === "hidden"}
      >
        <div
          ref={innerRef}
          className={cn(
            "h-full overflow-hidden border-r bg-muted/10 transition-[opacity,width] duration-200 ease-out motion-reduce:transition-none",
            mode === "hidden" ? "pointer-events-none opacity-0" : "opacity-100",
            (dragging || pinning) && "transition-[opacity] duration-150",
            snapIntent === "icons" && "opacity-45",
            snapIntent === "hide" && "opacity-20"
          )}
          style={{ width: dockedWidth || width }}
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
                instanceId={instanceId}
                filters={filters}
                onFilterChange={onFilterChange}
                torrentCounts={torrentCounts}
                categories={categories}
                tags={tags}
                headerActions={dockedHeaderActions}
                onOpenSectionFlyout={openSectionFlyout}
              />
            )
          ) : mode === "icons" ? (
            <FilterIconRail
              live={variantStyle === "live-rail"}
              filters={filters}
              onFilterChange={onFilterChange}
              torrentCounts={torrentCounts}
              openSection={effectiveFlyout.kind === "section" ? effectiveFlyout.section : null}
              totalActiveFilters={totalActiveFilters}
              onExpand={() => dockMode("docked")}
              onHide={hideSidebar}
              onClearAll={() => clearNarrowing(["sidebar"])}
              onToggleSection={openSectionFlyout}
            />
          ) : null}
        </div>
      </div>

      {mode !== "hidden" && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize filter sidebar"
          aria-valuenow={mode === "icons" ? railWidth : width}
          aria-valuemin={minDocked}
          aria-valuemax={MAX_WIDTH}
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
              dragging && "bg-primary"
            )}
          />
          <span
            ref={labelRef}
            className={cn(
              "absolute left-2 top-2 whitespace-nowrap rounded bg-foreground px-1.5 py-0.5 text-xs font-medium text-background shadow",
              !showWidthBadge && "hidden"
            )}
          />
          {dragging && snapBadgeText && (
            <span className="absolute left-2 top-2 whitespace-nowrap rounded bg-foreground px-1.5 py-0.5 text-xs font-medium text-background shadow">
              {snapBadgeText}
            </span>
          )}
        </div>
      )}

      <FilterSidebarFlyout
        flyout={effectiveFlyout}
        flyoutRef={flyoutRef}
        focusedSection={variantStyle === "live-rail"}
        fromHidden={mode === "hidden"}
        left={flyoutLeft}
        width={flyoutWidth}
        instanceId={instanceId}
        filters={filters}
        totalActiveFilters={totalActiveFilters}
        renderSidebar={renderSidebar}
        onClose={() => setFlyout(CLOSED_FLYOUT)}
        onDockIcons={() => dockMode("icons")}
        onPinFull={() => dockMode("docked", { instant: true, ensureFull: true })}
      />
    </>
  )
}
