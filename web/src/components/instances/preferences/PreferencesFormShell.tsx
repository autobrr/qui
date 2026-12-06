/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DialogActions } from "@/components/kit/DialogActions"
import { cn } from "@/lib/utils"
import { useCallback, useState, useSyncExternalStore, type FormEventHandler, type ReactNode } from "react"

interface PreferencesFormShellProps {
  children: ReactNode
  footer: ReactNode
  secondaryFooter?: ReactNode
  onSubmit: FormEventHandler<HTMLFormElement>
  noValidate?: boolean
  className?: string
  contentClassName?: string
  footerClassName?: string
}

export function PreferencesFormShell({
  children,
  footer,
  secondaryFooter,
  onSubmit,
  noValidate,
  className,
  contentClassName,
  footerClassName,
}: PreferencesFormShellProps) {
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null)
  const [contentElement, setContentElement] = useState<HTMLDivElement | null>(null)

  const subscribe = useCallback((onChange: () => void) => {
    if (!scrollElement) return () => {}
    const observer = new ResizeObserver(onChange)
    scrollElement.addEventListener("scroll", onChange, { passive: true })
    window.addEventListener("resize", onChange)
    observer.observe(scrollElement)
    if (contentElement) observer.observe(contentElement)
    return () => {
      scrollElement.removeEventListener("scroll", onChange)
      window.removeEventListener("resize", onChange)
      observer.disconnect()
    }
  }, [scrollElement, contentElement])

  const showTopFade = useSyncExternalStore(subscribe, () => !!scrollElement && scrollElement.scrollTop > 4)
  const showBottomFade = useSyncExternalStore(
    subscribe,
    () => !!scrollElement && scrollElement.scrollTop + scrollElement.clientHeight < scrollElement.scrollHeight - 4
  )

  return (
    <form onSubmit={onSubmit} noValidate={noValidate} className={cn("flex min-h-0 flex-1 flex-col", className)}>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          className={cn(
            "pointer-events-none absolute inset-x-0 top-0 z-10 h-8 bg-linear-to-b from-background via-background/50 to-transparent transition-opacity duration-150",
            showTopFade ? "opacity-100" : "opacity-0"
          )}
        />
        <div
          className={cn(
            "pointer-events-none absolute inset-x-0 bottom-0 z-10 h-8 bg-linear-to-t from-background via-background/50 to-transparent transition-opacity duration-150",
            showBottomFade ? "opacity-100" : "opacity-0"
          )}
        />
        <div ref={setScrollElement} className={cn("min-h-0 flex-1 overflow-y-auto md:pr-4 pb-8", contentClassName)}>
          <div ref={setContentElement}>
            {children}
          </div>
        </div>
      </div>
      <div
        className={cn(
          "-mx-4 shrink-0 border-t px-4 pt-3 backdrop-blur supports-backdrop-filter:bg-background/80 sm:-mx-6 sm:px-6",
          footerClassName
        )}
      >
        <DialogActions secondary={secondaryFooter}>
          {footer}
        </DialogActions>
      </div>
    </form>
  )
}
