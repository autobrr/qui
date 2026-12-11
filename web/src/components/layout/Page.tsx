/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { IncognitoToggle } from "@/components/layout/IncognitoToggle"
import { useIsDesktopHeaderVisible, usePageHeaderSlot, usePageHeaderUtilitySlot } from "@/components/layout/page-header-slot"
import { useTopBarTitleClassName } from "@/components/layout/top-bar-title"
import { TruncatedText } from "@/components/ui/truncated-text"
import { cn } from "@/lib/utils"
import { ChevronLeft } from "lucide-react"
import type { ReactNode } from "react"
import { createPortal } from "react-dom"

export type PageUtilityVariant = "ghost" | "outline"

interface PageProps {
  title: ReactNode
  description?: ReactNode
  badge?: ReactNode
  controls?: ReactNode
  utilityControls?: ReactNode | ((variant: PageUtilityVariant) => ReactNode)
  toolbar?: ReactNode
  phoneIncognito?: boolean
  fill?: boolean
  back?: { label: string; onClick: () => void }
  children: ReactNode
}

export function Page({ title, description, badge, controls, utilityControls, toolbar, phoneIncognito = false, fill = false, back, children }: PageProps) {
  const slot = usePageHeaderSlot()
  const utilitySlot = usePageHeaderUtilitySlot()
  const desktopHeader = useIsDesktopHeaderVisible()
  const topBarTitleClassName = useTopBarTitleClassName()
  const docked = slot !== null && desktopHeader && !back
  const showInlineIncognito = !desktopHeader

  const dockedHeader = docked && createPortal(
    <>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className={cn("min-w-0", topBarTitleClassName)}>
            <TruncatedText tooltipSide="bottom" className="block">{title}</TruncatedText>
          </h1>
          {badge && <div className="flex shrink-0 items-center leading-none">{badge}</div>}
        </div>
        {description && (
          <TruncatedText tooltipSide="bottom" className="block text-xs leading-tight text-muted-foreground">
            {description}
          </TruncatedText>
        )}
      </div>
      {controls && (
        <>
          <div className="peer flex shrink-0 items-center gap-1.5 sm:gap-2 empty:hidden">{controls}</div>
          <div aria-hidden="true" className="h-5 w-px shrink-0 bg-border peer-empty:hidden" />
        </>
      )}
    </>,
    slot
  )

  const resolvedUtilityControls = typeof utilityControls === "function"
    ? utilityControls(docked ? "ghost" : "outline")
    : utilityControls

  const dockedUtility = docked && utilitySlot !== null && resolvedUtilityControls && createPortal(
    resolvedUtilityControls,
    utilitySlot
  )

  return (
    <div className={cn("p-4 lg:p-6", !desktopHeader && "pt-0", fill && "lg:flex lg:h-full lg:flex-col lg:overflow-hidden")}>
      {dockedHeader}
      {dockedUtility}
      {!docked && (
        <div className="mb-6 flex shrink-0 flex-wrap items-start gap-x-4 gap-y-3">
          <div className="min-w-0 flex-auto space-y-1">
            {back && (
              <button
                type="button"
                onClick={back.onClick}
                className="-ml-2 flex min-h-10 items-center gap-0.5 rounded-md pr-2 pl-1 text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <ChevronLeft className="size-5" />
                {back.label}
              </button>
            )}
            <div className="flex min-h-9 items-center gap-x-4">
              <h1 className="mr-auto text-2xl font-semibold tracking-tight">{title}</h1>
              {badge}
            </div>
            {description && <p className="text-sm text-muted-foreground">{description}</p>}
          </div>
          {(toolbar || controls || resolvedUtilityControls || showInlineIncognito) && (
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 empty:hidden max-sm:w-full max-sm:flex-nowrap sm:gap-2">
              {toolbar}
              {controls}
              {resolvedUtilityControls}
              {showInlineIncognito && <IncognitoToggle keepOnPhone={phoneIncognito} />}
            </div>
          )}
        </div>
      )}
      {docked && toolbar && (
        <div className="sticky top-0 z-20 -mx-4 -mt-4 mb-4 shrink-0 border-b bg-background/95 px-4 py-2.5 backdrop-blur-xs lg:-mx-6 lg:-mt-6 lg:mb-6 lg:px-6">
          <div className="flex flex-wrap items-center gap-2">{toolbar}</div>
        </div>
      )}
      <div className={fill ? "flex flex-col lg:min-h-0 lg:flex-1" : "space-y-6"}>{children}</div>
    </div>
  )
}
