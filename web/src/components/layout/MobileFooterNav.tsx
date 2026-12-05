/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { openCommandPalette, preloadCommandPalette } from "@/components/command-palette/open"
import { LanguageMenuItems } from "@/components/layout/LanguageMenuItems"
import { MobileClientsTab } from "@/components/layout/MobileClientsTab"
import { NAV_ITEMS } from "@/components/layout/navigation"
import { groupStatus, useNavStatuses } from "@/components/layout/nav-status"
import { NavStatusMark } from "@/components/layout/NavStatusMark"
import { SystemNoticeMenuItems } from "@/components/layout/SystemNoticeMenuItems"
import { WhatsNewMenuItem, WhatsNewTabBadge } from "@/components/layout/WhatsNewMenuItem"
import { useWarmProblemReport } from "@/components/problem-reports/facts"
import { ProblemReportMenuItem } from "@/components/problem-reports/ProblemReportMenuItem"
import { openSupport } from "@/components/support/open"
import { useSupportShortcutHidden } from "@/components/support/reminder"
import { BetaBadge } from "@/components/transfers/BetaBadge"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { useMobileScroll } from "@/contexts/MobileScrollContext"
import { useTorrentSelectionContext } from "@/contexts/TorrentSelectionContext"
import { useAuth } from "@/hooks/useAuth"
import { useHasPremiumAccess } from "@/hooks/useLicense"
import { useOpenSystemNotice, useSystemNotices } from "@/hooks/useSystemNotices"
import { ensureNamespaces, languageNames } from "@/i18n"
import { api } from "@/lib/api"
import { flushBootDefer, useBootDeferred } from "@/lib/boot-defer"
import { getVersionLabel } from "@/lib/build-info"
import { demoLinks, isDemo } from "@/lib/demo"
import { tapKonamiEgg } from "@/lib/konami-egg"
import { systemNoticeDotColor, topSystemNoticeSeverity } from "@/lib/system-notice"
import { themeArea } from "@/lib/theme-areas"
import { hasSelection } from "@/lib/torrent-selection"
import { cn } from "@/lib/utils"
import { warmWhatsNew } from "@/components/whats-new/warm"
import { useQuery } from "@tanstack/react-query"
import { Link, useLocation, useSearch } from "@tanstack/react-router"
import {
  ChartColumn,
  Code,
  Copyright,
  Download,
  FileText,
  Globe,
  Heart,
  Home,
  Loader2,
  LogOut,
  Menu,
  Palette,
  Search as SearchIcon,
  Server,
  Settings
} from "lucide-react"
import { lazy, Suspense, useState } from "react"
import { useTranslation } from "react-i18next"

const LazyMobileAppearanceDialog = lazy(async () => {
  flushBootDefer()
  const [, mod] = await Promise.all([
    ensureNamespaces(["torrents", "settings"]),
    import("@/components/layout/MobileAppearanceDialog"),
  ])
  return { default: mod.MobileAppearanceDialog }
})

const LazySystemNoticeDialog = lazy(() => import("@/components/ui/SystemNotice").then(m => ({ default: m.SystemNoticeDialog })))

const MORE_PAGE_IDS = ["search", "cross-seed", "automations", "transfers", "backups", "rss"]
const MORE_PAGES = NAV_ITEMS.filter((item) => MORE_PAGE_IDS.includes(item.id))
const MORE_PATHS = [...MORE_PAGES.map((item) => item.href), "/settings"]

const tabClassName = "flex flex-col items-center justify-center gap-1 px-0.5 py-2 text-xs font-medium transition-colors min-w-0 flex-1"
const tabStateClassName = (active: boolean) => active ? "text-primary" : "text-muted-foreground hover:text-foreground"
const groupLabelClassName = "text-xs font-normal text-muted-foreground"

export function MobileFooterNav() {
  const { t, i18n } = useTranslation("common")
  const location = useLocation()
  const routeSearch = useSearch({ strict: false }) as Record<string, unknown> | undefined
  const { logout, isLoggingOut } = useAuth()
  const deferred = useBootDeferred()
  const navStatuses = useNavStatuses()
  const isSelectionMode = hasSelection(useTorrentSelectionContext().selection)
  const { isFooterVisible } = useMobileScroll()
  const [showThemeDialog, setShowThemeDialog] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const supportShortcutHidden = useSupportShortcutHidden()
  const { isSupporter } = useHasPremiumAccess()
  const appVersion = getVersionLabel()

  const { data: updateInfo } = useQuery({
    queryKey: ["latest-version"],
    queryFn: () => api.getLatestVersion(),
    enabled: deferred,
    refetchInterval: 2 * 60 * 1000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  })
  const systemNotices = useSystemNotices()
  const openSystemNotice = useOpenSystemNotice(systemNotices)
  const warmProblemReport = useWarmProblemReport()

  const isOnInstancePage = location.pathname === "/instances" || location.pathname.startsWith("/instances/")
  const isOnMorePage = MORE_PATHS.some((path) => location.pathname === path || location.pathname.startsWith(`${path}/`))
  const moreStatus = groupStatus(MORE_PAGES.map((item) => navStatuses[item.id]))

  if (isSelectionMode) {
    return null
  }

  return (
    <nav
      {...themeArea("mobile-nav")}
      className={cn(
        "fixed bottom-0 left-0 right-0 z-40 lg:hidden",
        "bg-background/80 backdrop-blur-md border-t border-border/50",
        "transition-transform duration-300",
        !isFooterVisible && "translate-y-full"
      )}
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="flex items-center justify-around h-16">
        {!isDemo && (
          <Link to="/dashboard" className={cn(tabClassName, tabStateClassName(location.pathname === "/dashboard"))}>
            <Home className="h-5 w-5" />
            <span className="max-w-full truncate">{t("mobileNav.dashboard")}</span>
          </Link>
        )}

        {!isDemo && (
          <Link to="/statistics" className={cn(tabClassName, tabStateClassName(location.pathname === "/statistics"))}>
            <ChartColumn className="h-5 w-5" />
            <span className="max-w-full truncate">{t("mobileNav.statistics")}</span>
          </Link>
        )}

        <button
          type="button"
          aria-haspopup="dialog"
          onPointerDown={() => void preloadCommandPalette()}
          onClick={() => openCommandPalette(isOnInstancePage ? String(routeSearch?.q ?? "") : "")}
          className={cn(tabClassName, tabStateClassName(false), "hover:cursor-pointer")}
        >
          <SearchIcon className="h-5 w-5" />
          <span className="max-w-full truncate">{t("mobileNav.find")}</span>
        </button>

        <MobileClientsTab />

        <DropdownMenu
          open={moreMenuOpen}
          onOpenChange={(open) => {
            setMoreMenuOpen(open)
            if (open) warmProblemReport()
            if (open && updateInfo) warmWhatsNew(updateInfo.body)
          }}
        >
          <DropdownMenuTrigger asChild>
            <button type="button" className={cn(tabClassName, tabStateClassName(isOnMorePage), "hover:cursor-pointer")}>
              <div className="relative">
                <Menu className="h-5 w-5" />
                {systemNotices.length > 0 && (
                  <span className={cn("absolute -top-1 -left-2 h-2.5 w-2.5 rounded-full", systemNoticeDotColor[topSystemNoticeSeverity(systemNotices)].fill)} />
                )}
                {updateInfo ? (
                  <Badge
                    className="absolute -top-1 -right-2 h-4 w-4 p-0 flex items-center justify-center bg-success hover:bg-success text-background"
                    variant="default"
                  >
                    <Download className="h-2.5 w-2.5" />
                  </Badge>
                ) : (
                  <WhatsNewTabBadge />
                )}
                {moreStatus?.kind === "problem" && (
                  <span className="absolute -right-1 -bottom-0.5 size-2.5 rounded-full bg-destructive">
                    <span className="sr-only">{moreStatus.label}</span>
                  </span>
                )}
                {moreStatus && moreStatus.kind !== "problem" && (
                  <span className="absolute -right-2 -bottom-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-10 text-primary-foreground tabular-nums">
                    {moreStatus.kind === "count" ? <span aria-hidden="true">{moreStatus.count}</span> : <Loader2 aria-hidden="true" className="size-2.5 animate-spin" />}
                    <span className="sr-only">{moreStatus.label}</span>
                  </span>
                )}
              </div>
              <span className="max-w-full truncate">{t("mobileNav.more")}</span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top" className={cn("mb-2 max-h-[calc(var(--radix-dropdown-menu-content-available-height)-0.5rem)] overflow-y-auto", systemNotices.length > 0 ? "w-72" : "w-60")}>
            <SystemNoticeMenuItems notices={systemNotices} onOpen={openSystemNotice.open} />
            {updateInfo && (
              <>
                <DropdownMenuItem asChild>
                  <Link to="/settings" search={{ tab: "application", modal: "whats-new" }} className="flex items-center gap-2 text-success focus:text-success">
                    <Download className="h-4 w-4" />
                    <div className="flex flex-col">
                      <span className="font-medium">{t("mobileNav.updateAvailable")}</span>
                      <span className="text-10 opacity-80">{t("mobileNav.updateVersion", { version: updateInfo.tag_name })}</span>
                    </div>
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <WhatsNewMenuItem />
            {!isDemo && (
              <>
                <DropdownMenuLabel className={groupLabelClassName}>{t("mobileNav.groupPages")}</DropdownMenuLabel>
                {MORE_PAGES.map((item) => {
                  const status = navStatuses[item.id]
                  return (
                    <DropdownMenuItem key={item.id} asChild>
                      <Link to={item.href} params={item.params} className="flex items-center gap-2">
                        <item.icon className="h-4 w-4" />
                        {t(item.titleKey)}
                        {item.id === "transfers" && <BetaBadge />}
                        {status && <NavStatusMark status={status} className={cn(status.kind === "running" && "text-muted-foreground")} />}
                      </Link>
                    </DropdownMenuItem>
                  )
                })}

                <DropdownMenuSeparator />
                <DropdownMenuLabel className={groupLabelClassName}>{t("mobileNav.settings")}</DropdownMenuLabel>
                <DropdownMenuItem asChild>
                  <Link to="/settings" className="flex items-center gap-2">
                    <Settings className="h-4 w-4" />
                    {t("nav.generalSettings")}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/settings" search={{ tab: "instances" }} className="flex items-center gap-2">
                    <Server className="h-4 w-4" />
                    {t("nav.manageInstances")}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/settings" search={{ tab: "logs" }} className="flex items-center gap-2">
                    <FileText className="h-4 w-4" />
                    {t("nav.logs")}
                  </Link>
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuItem onClick={() => setShowThemeDialog(true)}>
              <Palette className="h-4 w-4" />
              {t("nav.appearance")}
            </DropdownMenuItem>

            <DropdownMenuSeparator />
            <DropdownMenuLabel className={groupLabelClassName}>{t("mobileNav.groupApp")}</DropdownMenuLabel>
            {!supportShortcutHidden && (
              <DropdownMenuItem onClick={openSupport}>
                <Heart className="h-4 w-4 fill-current text-red-500" />
                {isSupporter ? t("support.supporter.title") : t("support.title")}
              </DropdownMenuItem>
            )}
            <ProblemReportMenuItem />
            {isDemo && demoLinks.map((link) => (
              <DropdownMenuItem asChild key={link.href}>
                <a href={link.href} target="_top" className="flex items-center gap-2">
                  <link.icon className="h-4 w-4" />
                  {t(link.labelKey)}
                </a>
              </DropdownMenuItem>
            ))}
            <div className="flex items-center justify-between px-3 py-2">
              <div
                className="flex touch-manipulation flex-col gap-0.5 text-10 text-muted-foreground/60 select-none"
                onClick={(event) => {
                  if (tapKonamiEgg(event.timeStamp)) setMoreMenuOpen(false)
                }}
              >
                <span className="font-medium text-muted-foreground/70">{t("mobileNav.version", { version: appVersion })}</span>
                <div className="flex items-center gap-1">
                  <Copyright className="h-2.5 w-2.5 flex-shrink-0" />
                  <span>{new Date().getFullYear()} autobrr</span>
                </div>
              </div>
              <a
                href="https://github.com/autobrr/qui"
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t("mobileNav.viewOnGitHub")}
                className="h-6 w-6 flex items-center justify-center text-muted-foreground/60 hover:text-foreground transition-colors"
              >
                <Code className="h-3.5 w-3.5" />
              </a>
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Globe className="h-4 w-4" />
                {languageNames[i18n.language as keyof typeof languageNames] ?? i18n.language}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <LanguageMenuItems />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            {!isDemo && (
              <DropdownMenuItem
                aria-busy={isLoggingOut || undefined}
                onSelect={(event) => {
                  event.preventDefault()
                  if (!isLoggingOut) logout()
                }}
                className="text-destructive focus:text-destructive flex items-center gap-2"
              >
                {isLoggingOut ? <Loader2 className="h-4 w-4 animate-spin text-destructive" /> : <LogOut className="h-4 w-4 text-destructive" />}
                {t("mobileNav.logout")}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {showThemeDialog && (
        <Suspense fallback={null}>
          <LazyMobileAppearanceDialog open={showThemeDialog} onOpenChange={setShowThemeDialog} />
        </Suspense>
      )}
      {openSystemNotice.notice && (
        <Suspense fallback={null}>
          <LazySystemNoticeDialog notice={openSystemNotice.notice} returnFocusTo={openSystemNotice.menuButton} onClose={openSystemNotice.close} />
        </Suspense>
      )}
    </nav>
  )
}
