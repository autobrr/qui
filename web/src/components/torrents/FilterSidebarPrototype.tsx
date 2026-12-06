/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/* eslint-disable */

import { HybridSidebar } from "@/components/torrents/FilterSidebarHybridPrototype"
import {
  publishModeLabel,
  readStorage,
  usePrototypeModeLabel,
  writeStorage,
  type HybridSidebarProps,
  type RenderSidebarOptions
} from "@/components/torrents/FilterSidebarPrototypeShared"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { navigateWithSearch } from "@/lib/router-search"
import { pickEnum } from "@/lib/search-params"
import { cn } from "@/lib/utils"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

export type { RenderSidebarOptions }

const VARIANTS = [
  { key: "current", name: "Today: fixed width" },
  { key: "AB1", name: "Adaptive tiers + rail" },
  { key: "AB2", name: "Live rail + smart compact" },
] as const

const VARIANT_KEYS = ["current", "AB1", "AB2"] as const

export type SidebarVariant = (typeof VARIANT_KEYS)[number]

const VARIANT_STORAGE_KEY = "qui-prototype-filter-sidebar-variant"

export function useSidebarVariant() {
  const search = useSearch({ strict: false }) as Record<string, unknown>
  const navigate = useNavigate()
  const fromUrl = pickEnum(search.variant, VARIANT_KEYS)
  const stored = pickEnum(readStorage(sessionStorage, VARIANT_STORAGE_KEY), VARIANT_KEYS)
  const showSwitcher = import.meta.env.DEV || fromUrl !== undefined || stored !== undefined
  const variant: SidebarVariant = fromUrl ?? stored ?? (import.meta.env.DEV ? "AB2" : "current")

  useEffect(() => {
    if (fromUrl !== undefined) writeStorage(sessionStorage, VARIANT_STORAGE_KEY, fromUrl)
  }, [fromUrl])

  const setVariant = useCallback((next: SidebarVariant) => {
    writeStorage(sessionStorage, VARIANT_STORAGE_KEY, next)
    navigateWithSearch({ navigate, search: { ...search, variant: next }, replace: true })
  }, [navigate, search])

  return { variant, setVariant, showSwitcher }
}

interface SlotProps extends HybridSidebarProps {
  variant: SidebarVariant
}

export function FilterSidebarSlot({ variant, ...props }: SlotProps) {
  if (variant === "AB1") return <HybridSidebar key="AB1" {...props} variantStyle="adaptive-tiers" />
  if (variant === "AB2") return <HybridSidebar key="AB2" {...props} variantStyle="live-rail" />
  return <FixedSidebar collapsed={props.collapsed} defaultWidth={props.defaultWidth} renderSidebar={props.renderSidebar} />
}

function FixedSidebar({
  collapsed,
  defaultWidth,
  renderSidebar,
}: Pick<HybridSidebarProps, "collapsed" | "defaultWidth" | "renderSidebar">) {
  useEffect(() => {
    publishModeLabel(collapsed ? "hidden" : "fixed")
  }, [collapsed])

  return (
    <div
      className={cn(
        "hidden md:flex shrink-0 h-full overflow-hidden transition-[flex-basis,width] duration-300 ease-in-out",
        collapsed && "basis-0"
      )}
      style={{ flexBasis: collapsed ? 0 : defaultWidth }}
      aria-hidden={collapsed}
    >
      <div
        className={cn(
          "h-full overflow-hidden transition-[transform,opacity,width] duration-300 ease-in-out",
          collapsed ? "-translate-x-full opacity-0 pointer-events-none" : "translate-x-0 opacity-100"
        )}
        style={{ width: defaultWidth }}
      >
        {renderSidebar()}
      </div>
    </div>
  )
}

interface SwitcherProps {
  variant: SidebarVariant
  onChange: (variant: SidebarVariant) => void
  listElement: HTMLElement | null
}

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, [role=\"dialog\"]") !== null)
}

export function PrototypeSwitcher({ variant, onChange, listElement }: SwitcherProps) {
  const [widths, setWidths] = useState<{ filters: number; list: number } | null>(null)
  const modeLabel = usePrototypeModeLabel()
  const index = VARIANTS.findIndex(candidate => candidate.key === variant)
  const current = VARIANTS[index]

  const step = useCallback((delta: number) => {
    onChange(VARIANTS[(index + delta + VARIANTS.length) % VARIANTS.length].key)
  }, [index, onChange])

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return
      if (event.key === "[") step(-1)
      else if (event.key === "]") step(1)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [step])

  useEffect(() => {
    const page = listElement?.parentElement
    if (!listElement || !page) return
    const measure = () => {
      const list = Math.round(listElement.getBoundingClientRect().width)
      setWidths({ list, filters: Math.round(page.getBoundingClientRect().width) - list })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(listElement)
    observer.observe(page)
    measure()
    return () => observer.disconnect()
  }, [listElement])

  return (
    <div className="fixed bottom-10 left-1/2 z-[100] flex -translate-x-1/2 items-center gap-1 rounded-full bg-foreground px-1.5 py-1 text-xs font-medium text-background shadow-lg">
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" aria-label="Previous variant" className="rounded-full p-1 hover:bg-background/20" onClick={() => step(-1)}>
            <ChevronLeft className="size-4" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" className="text-xs">Previous variant ( [ )</TooltipContent>
      </Tooltip>
      <span className="whitespace-nowrap px-1">
        {current.key === "current" ? current.name : `${current.key} · ${current.name}`}
      </span>
      <span className="whitespace-nowrap border-l border-background/30 pl-2 pr-1 opacity-80">
        {modeLabel}
      </span>
      {widths && (
        <span className="whitespace-nowrap border-l border-background/30 pl-2 pr-1 tabular-nums opacity-80">
          filters {widths.filters} px · list {widths.list} px
        </span>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" aria-label="Next variant" className="rounded-full p-1 hover:bg-background/20" onClick={() => step(1)}>
            <ChevronRight className="size-4" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" className="text-xs">Next variant ( ] )</TooltipContent>
      </Tooltip>
    </div>
  )
}
