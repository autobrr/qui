/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { Logo } from "@/components/ui/Logo"
import { NapsterLogo } from "@/components/ui/NapsterLogo"
import { SwizzinLogo } from "@/components/ui/SwizzinLogo"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { BELOW_LG_QUERY, useMediaQuery } from "@/hooks/useMediaQuery"
import { useSystemNotices } from "@/hooks/useSystemNotices"
import { useTheme } from "@/hooks/useTheme"
import { useUpdateBannerDismissed } from "@/hooks/useUpdateBannerDismissed"
import { useWhatsNewPrompt } from "@/hooks/useWhatsNewPrompt"
import { api } from "@/lib/api"
import { tapKonamiEgg } from "@/lib/konami-egg"
import { systemNoticeDotColor, topSystemNoticeSeverity } from "@/lib/system-notice"
import { cn } from "@/lib/utils"
import { useQuery } from "@tanstack/react-query"
import { PanelLeftOpen } from "lucide-react"
import type { ReactNode, Ref } from "react"
import { useTranslation } from "react-i18next"

interface HiddenSidebar {
  mode: "hidden"
  flyoutOpen: boolean
  openButtonRef?: Ref<HTMLButtonElement>
  onOpen: () => void
}

export type DockedSidebar = { mode: "full" | "icons" } | HiddenSidebar

interface HeaderBrandProps {
  sidebar: DockedSidebar
  className?: string
  children?: ReactNode
}

export function HeaderBrand({ sidebar, className, children }: HeaderBrandProps) {
  const sidebarDocks = !useMediaQuery(BELOW_LG_QUERY)
  if (!sidebarDocks) return <Brand className={className}>{children}</Brand>

  switch (sidebar.mode) {
    case "full":
      return null
    case "icons":
      return <Brand className={cn("ml-2", className)}>{children}</Brand>
    case "hidden":
      return <Brand className={className} lead={<OpenSidebarButton sidebar={sidebar} />}>{children}</Brand>
    default:
      return sidebar satisfies never
  }
}

function Brand({ lead, className, children }: { lead?: ReactNode; className?: string; children?: ReactNode }) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      {lead}
      <BrandLogo />
      {children}
    </div>
  )
}

export function ThemeLogo() {
  const { theme } = useTheme()
  if (theme === "swizzin") return <SwizzinLogo className="h-5 w-5" />
  if (theme === "napster") return <NapsterLogo className="h-5 w-5" />
  return <Logo className="h-5 w-5" />
}

export function BrandLogo() {
  return (
    <span
      data-testid="header-logo"
      className="-m-1 touch-manipulation select-none p-1"
      onClick={(event) => {
        tapKonamiEgg(event.timeStamp)
      }}
    >
      <ThemeLogo />
    </span>
  )
}

function OpenSidebarButton({ sidebar }: { sidebar: HiddenSidebar }) {
  const { t } = useTranslation("common")
  const systemNotices = useSystemNotices()
  const { data: updateInfo } = useQuery({ queryKey: ["latest-version"], queryFn: () => api.getLatestVersion(), enabled: false })
  const [updateDismissed] = useUpdateBannerDismissed()
  const showUpdate = Boolean(updateInfo) && !updateDismissed
  const whatsNew = useWhatsNewPrompt()
  const extras = [
    systemNotices.length > 0 && t("systemNotice.needsAttention"),
    showUpdate && t("updateBanner.updateAvailable"),
    whatsNew && t("updateBanner.whatsNew"),
  ].filter(Boolean)
  return (
    <Tooltip>
      <TooltipTrigger asChild onFocus={(event) => { if (!event.currentTarget.matches(":focus-visible")) event.preventDefault() }}>
        <Button
          ref={sidebar.openButtonRef}
          variant="ghost"
          size="icon"
          className="group relative text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          onClick={sidebar.onOpen}
          aria-label={[t("sidebar.showSidebar"), ...extras].join(", ")}
          aria-expanded={sidebar.flyoutOpen}
          aria-haspopup="dialog"
        >
          <PanelLeftOpen className="h-4 w-4" />
          {systemNotices.length > 0 && (
            <span aria-hidden="true" className={cn("absolute top-1.5 left-1.5 h-1.5 w-1.5 rounded-full ring-2 ring-background transition-colors group-hover:ring-muted", systemNoticeDotColor[topSystemNoticeSeverity(systemNotices)].fill)} />
          )}
          {showUpdate && <span aria-hidden="true" className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-success ring-2 ring-background transition-colors group-hover:ring-muted" />}
          {whatsNew && <span aria-hidden="true" className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-info ring-2 ring-background transition-colors group-hover:ring-muted" />}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="text-xs">
        {t("sidebar.showSidebar")}
        {extras.map((extra) => <span key={String(extra)} className="block opacity-70">{extra}</span>)}
      </TooltipContent>
    </Tooltip>
  )
}
