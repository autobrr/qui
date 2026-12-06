/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/* eslint-disable */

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
import { useEffect, useMemo, type ReactNode, type RefObject } from "react"
import { useTranslation } from "react-i18next"

export type FlyoutState = { kind: "closed" } | { kind: "section"; section: SectionKey } | { kind: "hidden" }

interface FilterSidebarFlyoutProps {
  flyout: FlyoutState
  flyoutRef: RefObject<HTMLDivElement | null>
  railRef: RefObject<HTMLDivElement | null>
  returnFocusTo: RefObject<HTMLElement | null>
  focusedSection: boolean
  fromHidden: boolean
  left: number
  width: number
  filters: TorrentFilters
  renderSidebar: (options?: RenderSidebarOptions) => ReactNode
  onClose: () => void
  onClearSection: (section: SectionKey) => void
  onDockIcons: () => void
  onPinFull: () => void
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex=\"-1\"])",
].join(",")

export function FilterSidebarFlyout({
  flyout,
  flyoutRef,
  railRef,
  returnFocusTo,
  focusedSection,
  fromHidden,
  left,
  width,
  filters,
  renderSidebar,
  onClose,
  onClearSection,
  onDockIcons,
  onPinFull,
}: FilterSidebarFlyoutProps) {
  const { t } = useTranslation("torrents")
  const isOpen = flyout.kind !== "closed"
  const sectionKey = flyout.kind === "section" ? flyout.section : null

  useEffect(() => {
    if (!isOpen) return
    const frame = requestAnimationFrame(() => {
      const container = flyoutRef.current
      if (!container) return
      const searchInput = container.querySelector<HTMLInputElement>("input[type=\"search\"], input[type=\"text\"], input:not([type])")
      if (searchInput && searchInput.offsetParent !== null) {
        searchInput.focus()
        return
      }
      container.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [flyoutRef, isOpen, sectionKey])

  useEffect(() => {
    if (!isOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return
      const target = event.target as HTMLElement | null
      if (!target) return
      if (flyoutRef.current?.contains(target)) return
      if (railRef.current?.contains(target)) return
      if (target.closest("[data-filter-header-trigger]")) return
      if (target.closest("[data-radix-popper-content-wrapper], [role=\"dialog\"], [role=\"alertdialog\"]")) return
      onClose()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (document.querySelector("[role=\"menu\"], [role=\"listbox\"], [role=\"alertdialog\"], [role=\"dialog\"]:not([data-filter-flyout]), [data-slot=\"popover-content\"]")) {
          return
        }
        event.stopPropagation()
        onClose()
        requestAnimationFrame(() => returnFocusTo.current?.focus())
        return
      }
      if (event.key === "Tab" && flyoutRef.current) {
        const nodes = Array.from(flyoutRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(el => el.offsetParent !== null)
        if (nodes.length === 0) return
        const first = nodes[0]
        const last = nodes[nodes.length - 1]
        if (event.shiftKey && (document.activeElement === first || document.activeElement === flyoutRef.current)) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    document.addEventListener("pointerdown", onPointerDown, true)
    window.addEventListener("keydown", onKeyDown, true)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true)
      window.removeEventListener("keydown", onKeyDown, true)
    }
  }, [flyoutRef, isOpen, onClose, railRef, returnFocusTo])

  const fullHeaderActions = useMemo(() => (
    <>
      {fromHidden && (
        <FilterHeaderButton label="Dock as live rail" onClick={onDockIcons}>
          <PanelLeftClose className="size-4" />
        </FilterHeaderButton>
      )}
      <FilterHeaderButton label="Keep open" onClick={onPinFull}>
        <Pin className="size-4" />
      </FilterHeaderButton>
    </>
  ), [fromHidden, onDockIcons, onPinFull])

  if (!isOpen) return null

  const activeSectionMeta = flyout.kind === "section"
    ? SECTIONS.find(section => section.key === flyout.section) ?? null
    : null
  const activeSectionCount = activeSectionMeta ? activeSectionMeta.count(filters) : 0
  const dialogLabel = activeSectionMeta ? t(activeSectionMeta.labelKey) : t("filterSidebar.title")

  const handleCloseButton = () => {
    onClose()
    requestAnimationFrame(() => returnFocusTo.current?.focus())
  }

  return (
    <>
      <div
        aria-hidden="true"
        className="absolute inset-y-0 right-0 z-30 hidden bg-black/15 md:block"
        style={{ left }}
      />
      <div
        ref={flyoutRef}
        role="dialog"
        aria-modal="false"
        aria-label={dialogLabel}
        data-filter-flyout=""
        tabIndex={-1}
        className="absolute inset-y-0 z-40 hidden flex-col border-r bg-background shadow-xl outline-none md:flex"
        style={{ left, width }}
      >
        {flyout.kind === "section" && focusedSection && activeSectionMeta ? (
          <>
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 py-1.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <activeSectionMeta.icon className="size-4 shrink-0 text-muted-foreground" />
                <h3 className="truncate text-sm font-semibold">{t(activeSectionMeta.labelKey)}</h3>
                {activeSectionCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onClearSection(activeSectionMeta.key)}
                    aria-label={`Clear ${t(activeSectionMeta.labelKey)} filters`}
                    className="inline-flex items-center"
                  >
                    <Badge variant="secondary" size="sm" className="gap-0.5 hover:bg-secondary/80">
                      <X className="size-2.5" />
                      {activeSectionCount}
                    </Badge>
                  </button>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <FilterHeaderButton label="Keep full sidebar open" onClick={onPinFull}>
                  <Pin className="size-4" />
                </FilterHeaderButton>
                <FilterHeaderButton label="Close" onClick={handleCloseButton}>
                  <X className="size-4" />
                </FilterHeaderButton>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              {renderSidebar({
                className: `${UNCAPPED} border-r-0! bg-transparent!`,
                forcedSection: flyout.section,
              })}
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
