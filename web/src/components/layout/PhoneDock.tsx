/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMobileScroll } from "@/contexts/MobileScrollContext"
import { themeArea } from "@/lib/theme-areas"
import { cn } from "@/lib/utils"
import { createContext, useContext, useMemo, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"

interface PhoneDockRows {
  rows: HTMLElement | null
  setRows: (rows: HTMLElement | null) => void
}

const PhoneDockContext = createContext<PhoneDockRows | null>(null)

export function PhoneDockProvider({ children }: { children: ReactNode }) {
  const [rows, setRows] = useState<HTMLElement | null>(null)
  const value = useMemo(() => ({ rows, setRows }), [rows])
  return <PhoneDockContext.Provider value={value}>{children}</PhoneDockContext.Provider>
}

export function PhoneDock({ children }: { children: ReactNode }) {
  const setRows = useContext(PhoneDockContext)?.setRows
  const { isFooterVisible } = useMobileScroll()

  return (
    <div
      {...themeArea("mobile-nav")}
      className={cn(
        "fixed inset-x-0 bottom-0 z-40 lg:hidden",
        "border-t border-border/50 bg-background/80 backdrop-blur-md",
        "transition-transform duration-300",
        !isFooterVisible && "translate-y-full"
      )}
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div ref={setRows} className="border-border/50 not-empty:border-b" />
      {children}
    </div>
  )
}

export function PhoneDockRow({ children }: { children: ReactNode }) {
  const rows = useContext(PhoneDockContext)?.rows
  return rows ? createPortal(children, rows) : null
}
