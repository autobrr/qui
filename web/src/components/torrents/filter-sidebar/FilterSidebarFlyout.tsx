/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { FilterSidebarSectionKey } from "@/lib/filter-sidebar"
import type { TorrentFilters } from "@/types"
import { PanelLeftClose, Pin, X } from "lucide-react"
import { useCallback, useMemo, useRef, type ReactNode, type RefObject } from "react"
import { useTranslation } from "react-i18next"
import { FilterHeaderButton } from "./FilterHeaderButton"
import { FILTER_SECTIONS, type FilterSidebarFlyoutState, type RenderSidebarOptions } from "./metadata"

interface FilterSidebarFlyoutProps {
  flyout: FilterSidebarFlyoutState
  railRef: RefObject<HTMLDivElement | null>
  returnFocusTo: RefObject<HTMLElement | null>
  fromHidden: boolean
  settingsSettled: boolean
  left: number
  width: number
  filters: TorrentFilters
  renderSidebar: (options?: RenderSidebarOptions) => ReactNode
  onClose: () => void
  onClearSection: (section: FilterSidebarSectionKey) => void
  onDockRail: () => void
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

const NESTED_OVERLAY_SELECTOR = [
  "[role=\"menu\"]",
  "[role=\"listbox\"]",
  "[role=\"alertdialog\"]",
  "[role=\"dialog\"]:not([data-filter-flyout])",
  "[data-slot=\"popover-content\"]",
].join(",")

export function FilterSidebarFlyout({
  flyout,
  railRef,
  returnFocusTo,
  fromHidden,
  settingsSettled,
  left,
  width,
  filters,
  renderSidebar,
  onClose,
  onClearSection,
  onDockRail,
  onPinFull,
}: FilterSidebarFlyoutProps) {
  const { t } = useTranslation("torrents")
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const restoreOpenerFocus = useCallback(() => {
    requestAnimationFrame(() => {
      if (returnFocusTo.current?.isConnected) {
        returnFocusTo.current.focus()
      }
    })
  }, [returnFocusTo])

  const dialogRef = useCallback((node: HTMLDivElement | null) => {
    if (!node) return

    const frame = requestAnimationFrame(() => {
      const searchInput = node.querySelector<HTMLInputElement>("input[type=\"search\"], input[type=\"text\"], input:not([type])")
      if (searchInput && searchInput.offsetParent !== null) {
        searchInput.focus()
        return
      }
      node.focus()
    })

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element)) return
      const target = event.target
      if (node.contains(target)) return
      if (railRef.current?.contains(target)) return
      if (target.closest("[data-filter-header-trigger]")) return
      if (document.querySelector(NESTED_OVERLAY_SELECTOR)) return
      if (target.closest("[data-radix-popper-content-wrapper], [role=\"dialog\"], [role=\"alertdialog\"], [data-slot=\"alert-dialog-overlay\"], [data-slot=\"dialog-overlay\"], [data-slot=\"sheet-overlay\"]")) return
      onCloseRef.current()
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (document.querySelector(NESTED_OVERLAY_SELECTOR)) {
          return
        }
        event.stopPropagation()
        onCloseRef.current()
        restoreOpenerFocus()
        return
      }
      if (event.key === "Tab") {
        const nodes = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => el.offsetParent !== null)
        if (nodes.length === 0) return
        const first = nodes[0]
        const last = nodes[nodes.length - 1]
        if (event.shiftKey && (document.activeElement === first || document.activeElement === node)) {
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
      cancelAnimationFrame(frame)
      document.removeEventListener("pointerdown", onPointerDown, true)
      window.removeEventListener("keydown", onKeyDown, true)
    }
  }, [railRef, restoreOpenerFocus])

  const fullHeaderActions = useMemo(() => (
    <>
      {fromHidden && (
        <FilterHeaderButton
          label={t("filterSidebar.adaptive.dockAsLiveRail")}
          disabled={!settingsSettled}
          onClick={onDockRail}
        >
          <PanelLeftClose className="size-4" />
        </FilterHeaderButton>
      )}
      <FilterHeaderButton
        label={t("filterSidebar.adaptive.keepOpen")}
        disabled={!settingsSettled}
        onClick={onPinFull}
      >
        <Pin className="size-4" />
      </FilterHeaderButton>
    </>
  ), [fromHidden, onDockRail, onPinFull, settingsSettled, t])

  if (flyout.kind === "closed") return null

  const activeSectionMeta = flyout.kind === "section"
    ? FILTER_SECTIONS.find((section) => section.key === flyout.section) ?? null
    : null
  const activeSectionCount = activeSectionMeta ? activeSectionMeta.count(filters) : 0
  const dialogLabel = activeSectionMeta ? t(activeSectionMeta.labelKey) : t("filterSidebar.title")

  const handleCloseButton = () => {
    onClose()
    restoreOpenerFocus()
  }

  return (
    <>
      <div
        aria-hidden="true"
        className="absolute inset-y-0 right-0 z-30 hidden bg-black/15 md:block"
        style={{ left }}
      />
      <div
        key={flyout.kind === "section" ? flyout.section : "hidden"}
        ref={dialogRef}
        role="dialog"
        aria-modal="false"
        aria-label={dialogLabel}
        data-filter-flyout=""
        tabIndex={-1}
        className="absolute inset-y-0 z-40 hidden flex-col border-r bg-background shadow-xl outline-none md:flex"
        style={{ left, width }}
      >
        {flyout.kind === "section" && activeSectionMeta ? (
          <>
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 py-1.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <activeSectionMeta.icon className="size-4 shrink-0 text-muted-foreground" />
                <h3 className="truncate text-sm font-semibold">{t(activeSectionMeta.labelKey)}</h3>
                {activeSectionCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onClearSection(activeSectionMeta.key)}
                    aria-label={t("filterSidebar.adaptive.clearSectionFilters", { section: t(activeSectionMeta.labelKey) })}
                    className="inline-flex h-5 items-center gap-0.5 rounded-full bg-secondary px-1.5 text-10 font-medium text-secondary-foreground transition-colors hover:bg-secondary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="size-2.5" />
                    <span className="tabular-nums">{activeSectionCount}</span>
                  </button>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <FilterHeaderButton
                  label={t("filterSidebar.adaptive.keepFullOpen")}
                  disabled={!settingsSettled}
                  onClick={onPinFull}
                >
                  <Pin className="size-4" />
                </FilterHeaderButton>
                <FilterHeaderButton label={t("filterSidebar.adaptive.close")} onClick={handleCloseButton}>
                  <X className="size-4" />
                </FilterHeaderButton>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              {renderSidebar({
                embedded: true,
                forcedSection: flyout.section,
              })}
            </div>
          </>
        ) : (
          renderSidebar({
            embedded: true,
            headerActions: fullHeaderActions,
          })
        )}
      </div>
    </>
  )
}
