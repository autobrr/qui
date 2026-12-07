/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { LinePlaceholder } from "@/components/kit/Placeholder"
import { Page } from "@/components/layout/Page"
import { ShownSectionContext } from "@/components/layout/shown-section"
import { SIDEWAYS_PHONE_QUERY, useIsMobile, useMediaQuery } from "@/hooks/useMediaQuery"
import { cn } from "@/lib/utils"
import { ChevronRight } from "lucide-react"
import { useCallback, useRef, useState, type MouseEvent, type ReactNode } from "react"

export interface SectionNavGroup<S extends string> {
  label?: string
  sections: readonly { value: S; label: string; status?: ReactNode; hint?: string }[]
}

interface SectionEntryProps {
  href?: string
  current?: boolean
  className: string
  onOpen: () => void
  onIntent: () => void
  intentOnPress?: boolean
  children: ReactNode
}

function opensElsewhere(event: MouseEvent) {
  return event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
}

function SectionEntry({ href, current, className, onOpen, onIntent, intentOnPress = false, children }: SectionEntryProps) {
  const shared = {
    className,
    "aria-current": current ? "page" as const : undefined,
    onFocus: onIntent,
    ...(intentOnPress ? { onPointerDown: onIntent } : { onPointerEnter: onIntent }),
  }
  if (href === undefined) {
    return <button type="button" onClick={onOpen} {...shared}>{children}</button>
  }
  return (
    <a
      href={href}
      onClick={(event) => {
        if (opensElsewhere(event)) return
        event.preventDefault()
        onOpen()
      }}
      {...shared}
    >
      {children}
    </a>
  )
}

interface SectionedPageProps<S extends string> {
  title: string
  description?: ReactNode
  badge?: ReactNode
  controls?: ReactNode
  notice?: ReactNode
  groups: readonly SectionNavGroup<S>[]
  section: S | undefined
  defaultSection: S
  onSectionChange: (section: S | undefined, options: { replace: boolean }) => void
  onSectionIntent?: (section: S) => void
  sectionHref?: (section: S) => string
  confirmLeave?: (leave: () => void) => void
  loading?: boolean
  children: (section: S) => ReactNode
}

export function SectionedPage<S extends string>({ title, description, badge, controls, notice, groups, section, defaultSection, onSectionChange, onSectionIntent, sectionHref, confirmLeave, loading = false, children }: SectionedPageProps<S>) {
  const rootRef = useRef<HTMLDivElement>(null)
  const sideways = useMediaQuery(SIDEWAYS_PHONE_QUERY)
  const phone = useIsMobile() || sideways
  const showMenu = phone && section === undefined
  const [menuTap, setMenuTap] = useState<{ tapped: S | undefined; seen: S | undefined }>({ tapped: undefined, seen: section })
  if (menuTap.seen !== section) setMenuTap({ tapped: section === menuTap.tapped ? section : undefined, seen: section })
  const menuScrollTop = useRef(0)

  const scroller = () => rootRef.current?.closest("main")

  const restoreMenuScroll = useCallback((menu: HTMLDivElement | null) => {
    rootRef.current = menu
    const main = menu?.closest("main")
    if (main) main.scrollTop = menuScrollTop.current
  }, [])

  const leaveWith = (leave: () => void) => {
    if (confirmLeave) confirmLeave(leave)
    else leave()
  }

  const openSection = (next: S, fromMenu: boolean) => {
    if (loading) return
    const open = () => {
      const main = scroller()
      if (main) {
        if (fromMenu) menuScrollTop.current = main.scrollTop
        main.scrollTop = 0
      }
      setMenuTap((tap) => ({ ...tap, tapped: fromMenu ? next : undefined }))
      onSectionChange(next, { replace: !fromMenu })
    }
    if (fromMenu || next === (section ?? defaultSection)) open()
    else leaveWith(open)
  }

  const backToMenu = () => leaveWith(() => {
    if (loading) return
    if (section !== undefined && menuTap.tapped === section) {
      window.history.back()
    } else {
      onSectionChange(undefined, { replace: true })
    }
  })

  if (showMenu) {
    return (
      <Page title={title} description={description} badge={badge} controls={controls}>
        <div ref={restoreMenuScroll} className="space-y-6">
          {notice}
          <PhoneMenu label={title} groups={groups} loading={loading} onSelect={(next) => openSection(next, true)} onIntent={onSectionIntent} sectionHref={sectionHref} />
        </div>
      </Page>
    )
  }

  const shown = section ?? defaultSection
  const sectionLabel = groups.flatMap((group) => group.sections).find((entry) => entry.value === shown)?.label ?? title
  const header = phone ? { title: loading ? <LinePlaceholder index={1} className="h-6" /> : sectionLabel, back: { label: title, onClick: backToMenu } } : { title, description, badge }

  return (
    <Page {...header} controls={controls}>
      {notice}
      <div ref={rootRef} className={cn(!phone && "flex items-start gap-6")}>
        {!phone && (
          <nav inert={loading} className="sticky top-4 max-h-[calc(100dvh-7rem)] w-56 shrink-0 space-y-5 overflow-y-auto lg:top-6" aria-label={title}>
            {groups.map((group, groupIndex) => (
              <div key={group.sections[0].value} className="space-y-1">
                {(loading ? group.label !== undefined : group.label) && <p className="px-3 pb-1 text-sm font-semibold text-foreground">{loading ? <LinePlaceholder index={groupIndex + 2} className="h-3.5" /> : group.label}</p>}
                {group.sections.map((entry, entryIndex) => (
                  <SectionEntry
                    key={entry.value}
                    href={sectionHref?.(entry.value)}
                    current={shown === entry.value}
                    onOpen={() => openSection(entry.value, false)}
                    onIntent={() => onSectionIntent?.(entry.value)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-sm font-medium transition-colors",
                      shown === entry.value ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent/50 hover:text-accent-foreground"
                    )}
                  >
                    <span className="min-w-0 flex-1">{loading ? <LinePlaceholder index={groupIndex + entryIndex} className="h-3.5" /> : entry.label}</span>
                    {entry.status && <span className="flex shrink-0 items-center">{entry.status}</span>}
                  </SectionEntry>
                ))}
              </div>
            ))}
          </nav>
        )}

        <div className={cn("space-y-6", !phone && "min-w-0 max-w-5xl flex-1")}>
          <ShownSectionContext.Provider value={phone ? sectionLabel : null}>{children(shown)}</ShownSectionContext.Provider>
        </div>
      </div>
    </Page>
  )
}

function PhoneMenu<S extends string>({ label, groups, loading, onSelect, onIntent, sectionHref }: { label: string; groups: readonly SectionNavGroup<S>[]; loading: boolean; onSelect: (section: S) => void; onIntent?: (section: S) => void; sectionHref?: (section: S) => string }) {
  return (
    <nav inert={loading} aria-label={label} className="space-y-6">
      {groups.map((group, groupIndex) => (
        <div key={group.sections[0].value} className="space-y-2">
          {(loading ? group.label !== undefined : group.label) && <h2 className="px-1 text-sm font-medium text-muted-foreground">{loading ? <LinePlaceholder index={groupIndex + 2} className="h-3.5" /> : group.label}</h2>}
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {group.sections.map((entry, entryIndex) => (
              <li key={entry.value}>
                <SectionEntry
                  href={sectionHref?.(entry.value)}
                  onOpen={() => onSelect(entry.value)}
                  onIntent={() => onIntent?.(entry.value)}
                  intentOnPress
                  className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left text-[15px] font-medium outline-none transition-colors active:bg-accent hover:bg-accent/50 focus-visible:bg-accent/50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block">{loading ? <LinePlaceholder index={groupIndex + entryIndex} className="h-3.5" /> : entry.label}</span>
                    {(loading ? entry.hint !== undefined : entry.hint) && <span className="block text-xs font-normal text-muted-foreground">{loading ? <LinePlaceholder className="h-2.5 w-40" /> : entry.hint}</span>}
                  </span>
                  {entry.status && <span className="flex shrink-0 items-center">{entry.status}</span>}
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                </SectionEntry>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  )
}
