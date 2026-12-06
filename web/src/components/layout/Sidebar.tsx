/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { findInstanceMarkIcon } from "@/components/instances/marks/instance-mark-icons"
import { MarkGlyph } from "@/components/instances/marks/InstanceMarkIcon"
import { Button } from "@/components/ui/button"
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
import { LanguageMenuItems } from "@/components/layout/LanguageMenuItems"
import { shellSkeletonAge } from "@/components/layout/loading-handoff"
import { NAV_ITEMS } from "@/components/layout/navigation"
import { sidebarIconOnlyRowClassName as iconOnlyRowClassName, sidebarRowClassName as rowClassName, sidebarRowStateClassName as rowStateClassName } from "@/components/layout/shell-classes"
import { useNavStatuses } from "@/components/layout/nav-status"
import { NavStatusMark } from "@/components/layout/NavStatusMark"
import { SidebarNoInstances } from "@/components/layout/SidebarNoInstances"
import { useWarmProblemReport } from "@/components/problem-reports/facts"
import { ProblemReportMenuItem } from "@/components/problem-reports/ProblemReportMenuItem"
import { SidebarProblemReportButton } from "@/components/problem-reports/SidebarProblemReportButton"
import { BetaBadge } from "@/components/transfers/BetaBadge"
import { UnifiedScopeDropdownSection } from "@/components/layout/UnifiedScopeDropdownSection"
import { Logo } from "@/components/ui/Logo"
import { NapsterLogo } from "@/components/ui/NapsterLogo"
import { Separator } from "@/components/ui/separator"
import { SwizzinLogo } from "@/components/ui/SwizzinLogo"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedText } from "@/components/ui/truncated-text"
import { SystemNoticeList } from "@/components/ui/SystemNoticeList"
import { UpdateBanner } from "@/components/ui/UpdateBanner"
import { LazyWhatsNewDialog } from "@/components/whats-new/LazyWhatsNewDialog"
import { WhatsNewIcon } from "@/components/whats-new/WhatsNewIcon"
import { warmWhatsNew } from "@/components/whats-new/warm"
import { useAuth } from "@/hooks/useAuth"
import { useCrossSeedInstanceState } from "@/hooks/useCrossSeedInstanceState"
import { instancesQuery } from "@/hooks/useInstances"
import { usePersistedCompactViewState } from "@/hooks/usePersistedCompactViewState"
import { useRunningRelease } from "@/hooks/useRunningRelease"
import { usePersistedUnifiedInstanceFilter } from "@/hooks/usePersistedUnifiedInstanceFilter"
import { useTheme } from "@/hooks/useTheme"
import { useClientSettingsSettled } from "@/lib/client-settings"
import { getVersionLabel } from "@/lib/build-info"
import { tapKonamiEgg } from "@/lib/konami-egg"
import { demoLinks, isDemo } from "@/lib/demo"
import { instanceMarkEmoji, useInstanceMark } from "@/lib/instance-marks"
import { ALL_INSTANCES_ID, instanceInitials, normalizeUnifiedInstanceIds } from "@/lib/instances"
import { cn, collapseRowClassName } from "@/lib/utils"
import { useQuery } from "@tanstack/react-query"
import { Link, useLocation, useNavigate, useSearch } from "@tanstack/react-router"
import { navigateWithSearch } from "@/lib/router-search"
import { themeArea } from "@/lib/theme-areas"
import {
  Code,
  Copyright,
  Globe,
  Loader2,
  Ellipsis,
  LogOut,
  PanelLeftClose,
  PanelLeftDashed,
  PanelLeftOpen,
  Pin,
  Rss,
  SearchCode
} from "lucide-react"
import { useCallback, useMemo, useState, type MouseEvent, type ReactElement, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

const footerButtonClassName = "h-6 w-6 text-sidebar-foreground/40 hover:text-sidebar-foreground"
const versionClassName = "w-fit text-left font-medium whitespace-normal text-sidebar-foreground/50 [overflow-wrap:anywhere]"
const versionLinkClassName = cn(versionClassName, "-mx-1 rounded-sm px-1 hover:text-sidebar-foreground")

function IconOnlyLabel({ show, label, children }: { show: boolean; label: ReactNode; children: ReactElement }) {
  return (
    <Tooltip delayDuration={150} disabled={!show}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" className="max-w-64 break-words text-xs">{label}</TooltipContent>
    </Tooltip>
  )
}

const morphClassName = (shown: boolean) => cn("transition-[opacity,scale] duration-200 ease-out motion-reduce:transition-none", !shown && "scale-50 opacity-0")

interface SidebarMarkProps {
  instanceId: number
  autoLetters: string
  iconOnly: boolean
  isActive: boolean
  problem?: boolean
}

export function SidebarMark({ instanceId, autoLetters, iconOnly, isActive, problem }: SidebarMarkProps) {
  const [mark] = useInstanceMark(instanceId)
  const letters = findInstanceMarkIcon(mark.icon) || instanceMarkEmoji(mark) ? "" : mark.letters || autoLetters
  const showLetters = iconOnly && letters !== ""
  return (
    <span className="relative size-4 shrink-0">
      <MarkGlyph mark={mark} problem={problem} colored={!isActive} className={morphClassName(!showLetters)} />
      {letters && (
        <MarkGlyph mark={mark} letters={letters} problem={problem} colored={!isActive} className={cn("absolute inset-0", morphClassName(showLetters))} />
      )}
    </span>
  )
}

interface SidebarProps {
  iconOnly: boolean
  onToggleIconOnly?: () => void
  onHide?: () => void
  flyout?: boolean
  onPin?: () => void
}

export function SidebarHeaderButton({ label, tooltipSide, onClick, disabled, className, children }: { label: string; tooltipSide: "right" | "bottom"; onClick?: (event: MouseEvent<HTMLButtonElement>) => void; disabled?: boolean; className?: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild onFocus={(event) => { if (!event.currentTarget.matches(":focus-visible")) event.preventDefault() }}>
        <Button
          variant="ghost"
          size="icon"
          className={cn("h-7 w-7 flex-shrink-0 bg-sidebar text-sidebar-foreground/50 hover:text-sidebar-foreground", className)}
          onClick={disabled ? undefined : onClick}
          aria-disabled={disabled || undefined}
          aria-label={label}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side={tooltipSide} className="text-xs">{label}</TooltipContent>
    </Tooltip>
  )
}

export function Sidebar({ iconOnly, onToggleIconOnly, onHide, flyout = false, onPin }: SidebarProps) {
  const { t } = useTranslation("common")
  const location = useLocation()
  const navigate = useNavigate()
  const routeSearch = useSearch({ strict: false }) as Record<string, unknown> | undefined
  const { logout, isLoggingOut } = useAuth()
  const { theme } = useTheme()
  const navStatuses = useNavStatuses()
  const settingsSettled = useClientSettingsSettled()
  const [skeletonIconOnly, setSkeletonIconOnly] = useState<boolean | null>(() => (shellSkeletonAge() > 0 ? iconOnly : null))
  if (skeletonIconOnly !== null && skeletonIconOnly !== iconOnly) setSkeletonIconOnly(null)
  const replacesSkeleton = skeletonIconOnly !== null

  const { data: instances, isPending: instancesPending } = useQuery(instancesQuery)
  const activeInstances = useMemo(
    () => (instances ?? []).filter(instance => instance.isActive),
    [instances]
  )
  const activeInstanceIds = useMemo(
    () => activeInstances.map(instance => instance.id),
    [activeInstances]
  )
  const activeInstanceInitials = useMemo(
    () => instanceInitials(activeInstances.map(instance => instance.name)),
    [activeInstances]
  )
  const [persistedUnifiedFilter, saveUnifiedFilter] = usePersistedUnifiedInstanceFilter()
  const normalizedUnifiedInstanceIds = useMemo(
    () => normalizeUnifiedInstanceIds(persistedUnifiedFilter, activeInstanceIds),
    [persistedUnifiedFilter, activeInstanceIds]
  )
  const effectiveUnifiedInstanceIds = normalizedUnifiedInstanceIds.length > 0? normalizedUnifiedInstanceIds: activeInstanceIds
  const isAllInstancesActive = location.pathname === "/instances" || location.pathname === "/instances/"
  const hasMultipleActiveInstances = activeInstances.length > 1
  const applyUnifiedScope = useCallback((nextIds: number[]) => {
    const normalizedIds = normalizeUnifiedInstanceIds(nextIds, activeInstanceIds)
    saveUnifiedFilter(normalizedIds)
    const nextSearch: Record<string, unknown> = isAllInstancesActive ? { ...(routeSearch || {}) } : {}

    navigateWithSearch({
      navigate,
      to: "/instances",
      search: nextSearch,
      replace: isAllInstancesActive,
    })
  }, [activeInstanceIds, isAllInstancesActive, navigate, routeSearch, saveUnifiedFilter])
  const toggleUnifiedScopeInstance = useCallback((instanceId: number) => {
    const currentlySelected = effectiveUnifiedInstanceIds.includes(instanceId)
    const nextIds = currentlySelected? effectiveUnifiedInstanceIds.filter(id => id !== instanceId): [...effectiveUnifiedInstanceIds, instanceId]

    if (nextIds.length === 0) {
      return
    }

    applyUnifiedScope(nextIds)
  }, [applyUnifiedScope, effectiveUnifiedInstanceIds])
  const hasConfiguredInstances = (instances?.length ?? 0) > 0

  const { state: crossSeedInstanceState } = useCrossSeedInstanceState()

  const appVersion = getVersionLabel()
  const versionLabel = t("sidebar.version", { version: appVersion })
  const { release: runningRelease, dismissPrompt } = useRunningRelease()
  const [runningNotesOpen, setRunningNotesOpen] = useState(false)
  const showRunningNotes = () => {
    setRunningNotesOpen(true)
    dismissPrompt()
  }

  const brand = (
    <span
      className="flex touch-manipulation select-none items-center gap-2"
      onClick={(event) => {
        tapKonamiEgg(event.timeStamp)
      }}
    >
      {theme === "swizzin" ? (
        <SwizzinLogo className="h-5 w-5" />
      ) : theme === "napster" ? (
        <NapsterLogo className="h-5 w-5" />
      ) : (
        <Logo className="h-5 w-5" />
      )}
      qui
    </span>
  )

  const fadeClassName = "transition-opacity duration-200 motion-reduce:transition-none"
  const labelClassName = cn(fadeClassName, iconOnly && "opacity-0")
  const rowLabelClassName = (fullWidthClassName: string) => cn("flex min-w-0 flex-1 items-center gap-3 whitespace-nowrap", labelClassName, iconOnly && [fullWidthClassName, "shrink-0"])
  const swapClassName = (shown: boolean) => cn("transition-opacity duration-100 motion-reduce:transition-none", shown ? "delay-100" : "opacity-0")
  const cornerDotClassName = cn("absolute left-[31px] top-1 h-1.5 w-1.5 rounded-full", fadeClassName, !iconOnly && "opacity-0")
  const warmRunningNotes = () => warmWhatsNew(runningRelease?.body)
  const warmProblemReport = useWarmProblemReport()
  const iconOnlyToggleLabel = iconOnly ? t("sidebar.expandSidebar") : t("sidebar.collapseToIcons")
  const IconOnlyToggleIcon = iconOnly ? PanelLeftOpen : PanelLeftClose
  const { viewMode } = usePersistedCompactViewState("desktop")

  return (
    <div {...themeArea("app-sidebar")} className="flex h-full w-full flex-col border-r bg-sidebar border-sidebar-border">
      <div className={cn("flex flex-shrink-0 items-center pl-6 pr-[18px]", viewMode === "dense" ? "h-12" : "h-16")}>
        <h2 inert={iconOnly} className={cn("flex min-w-0 flex-1 items-center overflow-hidden whitespace-nowrap text-lg font-semibold text-sidebar-foreground", labelClassName)}>
          {isDemo ? (
            <a href="/" target="_top" className="flex items-center gap-2 hover:opacity-80">{brand}</a>
          ) : brand}
        </h2>
        <div className="sticky right-[18px] -ml-1.5 flex flex-shrink-0 items-center gap-0.5">
          {flyout ? (
            <SidebarHeaderButton label={t("sidebar.keepOpen")} tooltipSide="bottom" onClick={onPin} disabled={!settingsSettled}>
              <Pin className="h-4 w-4" />
            </SidebarHeaderButton>
          ) : (
            <>
              {!iconOnly && onHide && (
                <SidebarHeaderButton
                  label={t("sidebar.hideSidebar")}
                  tooltipSide="bottom"
                  onClick={onHide}
                  disabled={!settingsSettled}
                  className={replacesSkeleton ? undefined : "transition-[opacity,visibility] delay-300 duration-150 starting:invisible starting:opacity-0 motion-reduce:transition-none motion-reduce:delay-0"}
                >
                  <PanelLeftDashed className="h-4 w-4" />
                </SidebarHeaderButton>
              )}
              <SidebarHeaderButton label={iconOnlyToggleLabel} tooltipSide={iconOnly ? "right" : "bottom"} onClick={(event) => { if (event.detail <= 1) onToggleIconOnly?.() }} disabled={!settingsSettled}>
                <IconOnlyToggleIcon className="h-4 w-4" />
              </SidebarHeaderButton>
            </>
          )}
        </div>
      </div>

      <nav className={cn("flex flex-1 min-h-0 flex-col overflow-y-auto px-3", iconOnly && "[scrollbar-width:none]")}>
        <div className="space-y-0.5 short:space-y-px">
          {!isDemo && NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const isActive = item.isActive? item.isActive(location.pathname, location.search): location.pathname === item.href

            const title = t(item.titleKey)
            const status = navStatuses[item.id]

            return (
              <IconOnlyLabel
                key={item.id}
                show={iconOnly}
                label={status ? <>{title}<span className="block opacity-70">{status.label}</span></> : title}
              >
                <Link
                  to={item.href}
                  params={item.params}
                  search={item.search}
                  className={cn(rowClassName, iconOnly && iconOnlyRowClassName, rowStateClassName(isActive))}
                >
                  <Icon className="h-4 w-4 flex-shrink-0" />
                  <span className={rowLabelClassName("min-w-45")}>
                    {title}
                    {item.id === "transfers" && <BetaBadge />}
                    {status && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="ml-auto flex items-center">
                            <NavStatusMark status={status} className={cn(status.kind === "running" && (isActive ? "text-sidebar-primary-foreground/70" : "text-sidebar-foreground/70"))} />
                          </span>
                        </TooltipTrigger>
                        <TooltipContent side="right" className="text-xs">{status.label}</TooltipContent>
                      </Tooltip>
                    )}
                  </span>
                  {status && (
                    <span className={cn(cornerDotClassName, status.kind === "problem" ? "bg-destructive" : isActive ? "bg-sidebar-primary-foreground" : "bg-primary")} aria-hidden="true" />
                  )}
                </Link>
              </IconOnlyLabel>
            )
          })}
          {isDemo && demoLinks.map((link) => (
            <IconOnlyLabel key={link.href} show={iconOnly} label={t(link.labelKey)}>
              <a
                href={link.href}
                target="_top"
                className={cn(rowClassName, iconOnly && iconOnlyRowClassName, "text-sidebar-foreground transition-all duration-200 ease-out hover:bg-sidebar-accent hover:text-sidebar-accent-foreground")}
              >
                <link.icon className="h-4 w-4 flex-shrink-0" />
                <span className={labelClassName}>{t(link.labelKey)}</span>
              </a>
            </IconOnlyLabel>
          ))}
        </div>

        <Separator className="my-2 short:my-1.5" />

        <div className={cn("shrink-0", collapseRowClassName(iconOnly))}>
          <p className="min-h-0 overflow-hidden whitespace-nowrap px-3 text-xs font-semibold uppercase tracking-wider text-sidebar-foreground/70">
            {t("sidebar.instances")}
          </p>
        </div>
        <div className={cn("mt-1 space-y-0.5 overflow-y-auto short:space-y-px", iconOnly ? "[scrollbar-width:none]" : "pr-1", hasMultipleActiveInstances ? "min-h-24" : "shrink-0")}>
          {hasMultipleActiveInstances && (
            <>
              {iconOnly ? (
                <IconOnlyLabel
                  show
                  label={(
                    <>
                      {t("unifiedScope.unified")}
                      {effectiveUnifiedInstanceIds.length !== activeInstances.length && (
                        <span className="block tabular-nums opacity-70">{effectiveUnifiedInstanceIds.length}/{activeInstances.length}</span>
                      )}
                    </>
                  )}
                >
                  <Link to="/instances" className={cn(rowClassName, iconOnlyRowClassName, rowStateClassName(isAllInstancesActive))}>
                    <SidebarMark instanceId={ALL_INSTANCES_ID} autoLetters="" iconOnly isActive={isAllInstancesActive} />
                    <span className="opacity-0">{t("unifiedScope.unified")}</span>
                  </Link>
                </IconOnlyLabel>
              ) : (
                <UnifiedScopeDropdownSection
                  activeInstances={activeInstances}
                  effectiveUnifiedInstanceIds={effectiveUnifiedInstanceIds}
                  isAllInstancesRoute={isAllInstancesActive}
                  onResetUnifiedScope={() => applyUnifiedScope(activeInstanceIds)}
                  onToggleUnifiedScopeInstance={toggleUnifiedScopeInstance}
                  scopeKeyPrefix="sidebar-scope"
                  variant="sidebar"
                  enterAnimation={!replacesSkeleton}
                />
              )}
              <Separator className="my-1" />
            </>
          )}
          {activeInstances.map((instance, index) => {
            const instancePath = `/instances/${instance.id}`
            const isActive = location.pathname === instancePath || location.pathname.startsWith(`${instancePath}/`)
            const csState = crossSeedInstanceState[instance.id]
            const hasRss = csState?.rssEnabled || csState?.rssRunning
            const hasSearch = csState?.searchRunning


            return (
              <IconOnlyLabel
                key={instance.id}
                show={iconOnly}
                label={(
                  <>
                    {instance.name}
                    {!instance.connected && <span className="block opacity-70">{t("header.disconnected")}</span>}
                    {hasRss && <span className="block opacity-70">{csState?.rssRunning ? t("sidebar.rssRunning") : t("sidebar.rssEnabled")}</span>}
                    {hasSearch && <span className="block opacity-70">{t("sidebar.scanRunning")}</span>}
                  </>
                )}
              >
                <Link
                  to="/instances/$instanceId"
                  params={{ instanceId: instance.id.toString() }}
                  className={cn(rowClassName, iconOnly && iconOnlyRowClassName, rowStateClassName(isActive))}
                >
                  {!instance.connected && !iconOnly ? (
                    <Tooltip>
                      <TooltipTrigger asChild openOnTap>
                        <span className="flex">
                          <SidebarMark instanceId={instance.id} autoLetters={activeInstanceInitials[index]} iconOnly={iconOnly} isActive={isActive} problem />
                          <span className="sr-only">{t("header.disconnected")}</span>
                        </span>
                      </TooltipTrigger>
                      <TooltipContent side="right" className="text-xs">{t("header.disconnected")}</TooltipContent>
                    </Tooltip>
                  ) : (
                    <SidebarMark instanceId={instance.id} autoLetters={activeInstanceInitials[index]} iconOnly={iconOnly} isActive={isActive} problem={!instance.connected} />
                  )}
                  <span className={rowLabelClassName("min-w-44")}>
                    <TruncatedText className="max-w-36" openOnTap={false}>{instance.name}</TruncatedText>
                    <span className="ml-auto flex items-center gap-1.5">
                      {hasRss && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="flex items-center">
                              {csState?.rssRunning ? (
                                <Loader2 className={cn(
                                  "h-3 w-3 animate-spin",
                                  isActive ? "text-sidebar-primary-foreground/70" : "text-sidebar-foreground/70"
                                )} />
                              ) : (
                                <Rss className={cn(
                                  "h-3 w-3",
                                  isActive ? "text-sidebar-primary-foreground/70" : "text-sidebar-foreground/70"
                                )} />
                              )}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent side="right" className="text-xs">
                            {csState?.rssRunning ? t("sidebar.rssRunning") : t("sidebar.rssEnabled")}
                          </TooltipContent>
                        </Tooltip>
                      )}
                      {hasSearch && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="flex items-center">
                              <SearchCode className={cn(
                                "h-3 w-3",
                                isActive ? "text-sidebar-primary-foreground/70" : "text-sidebar-foreground/70"
                              )} />
                            </span>
                          </TooltipTrigger>
                          <TooltipContent side="right" className="text-xs">
                            {t("sidebar.scanRunning")}
                          </TooltipContent>
                        </Tooltip>
                      )}
                    </span>
                  </span>
                </Link>
              </IconOnlyLabel>
            )
          })}
          {activeInstances.length === 0 && <SidebarNoInstances pending={instancesPending} hasInstances={hasConfiguredInstances} iconOnly={iconOnly} />}
        </div>

        <div className="mt-auto space-y-3 pt-2 empty:hidden">
          <SystemNoticeList iconOnly={iconOnly} />
          <UpdateBanner iconOnly={iconOnly} installInSettings={flyout} />
        </div>
      </nav>

      <div className="flex-shrink-0 px-3 pt-1.5 pb-2">
        <Separator className="mb-1.5" />

        <div className={cn("relative flex items-center justify-between pl-3", iconOnly && "w-58")}>
          <div inert={iconOnly} className={cn("flex min-w-0 flex-col gap-1 text-10 text-sidebar-foreground/40 select-none whitespace-nowrap", swapClassName(!iconOnly))}>
            {runningRelease ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  {flyout ? (
                    <Link to="/settings" search={{ tab: "application", modal: "running-notes" }} className={versionLinkClassName}>
                      {versionLabel}
                    </Link>
                  ) : (
                    <button type="button" onClick={showRunningNotes} onPointerEnter={warmRunningNotes} onFocus={warmRunningNotes} className={versionLinkClassName}>
                      {versionLabel}
                    </button>
                  )}
                </TooltipTrigger>
                <TooltipContent side="top" className="text-xs">
                  {t("updateBanner.whatsNew")}
                </TooltipContent>
              </Tooltip>
            ) : (
              <span className={versionClassName}>{versionLabel}</span>
            )}
            <div className="flex items-center gap-1">
              <Copyright className="h-2.5 w-2.5" />
              <span>{new Date().getFullYear()} autobrr</span>
            </div>
          </div>
          <DropdownMenu
            onOpenChange={(open) => {
              if (!open) return
              warmRunningNotes()
              warmProblemReport()
            }}
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    inert={!iconOnly}
                    className={cn(footerButtonClassName, "absolute left-2", swapClassName(iconOnly))}
                    aria-label={t("kit.moreActions")}
                  >
                    <Ellipsis className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent side="right" className="text-xs">
                {t("kit.moreActions")}
              </TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" side="right">
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                {versionLabel}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {runningRelease && (
                <DropdownMenuItem onSelect={showRunningNotes}>
                  <WhatsNewIcon className="h-4 w-4" />
                  {t("updateBanner.whatsNew")}
                </DropdownMenuItem>
              )}
              {onHide && (
                <DropdownMenuItem onClick={onHide} disabled={!settingsSettled}>
                  <PanelLeftDashed className="h-4 w-4" />
                  {t("sidebar.hideSidebar")}
                </DropdownMenuItem>
              )}
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="gap-2">
                  <Globe className="h-4 w-4 text-muted-foreground" />
                  {t("sidebar.language")}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent><LanguageMenuItems /></DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuItem asChild>
                <a href="https://github.com/autobrr/qui" target="_blank" rel="noopener noreferrer">
                  <Code className="h-4 w-4" />
                  {t("sidebar.viewOnGitHub")}
                </a>
              </DropdownMenuItem>
              <ProblemReportMenuItem />
              {!isDemo && (
                <DropdownMenuItem
                  aria-busy={isLoggingOut || undefined}
                  onSelect={(event) => {
                    event.preventDefault()
                    if (!isLoggingOut) logout()
                  }}
                >
                  {isLoggingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
                  {t("sidebar.logout")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <div inert={iconOnly} className={cn("flex shrink-0 items-center gap-0.5", labelClassName)}>
            <SidebarProblemReportButton className={footerButtonClassName} expanded={!iconOnly && !flyout} />
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className={footerButtonClassName}
                      aria-label={t("sidebar.language")}
                    >
                      <Globe className="h-3.5 w-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent side="top" className="text-xs">
                  {t("sidebar.language")}
                </TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end" side="top">
                <LanguageMenuItems />
              </DropdownMenuContent>
            </DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className={footerButtonClassName}
                  asChild
                >
                  <a
                    href="https://github.com/autobrr/qui"
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t("sidebar.viewOnGitHub")}
                  >
                    <Code className="h-3.5 w-3.5" />
                  </a>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" className="text-xs">
                {t("sidebar.viewOnGitHub")}
              </TooltipContent>
            </Tooltip>
            {!isDemo && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={footerButtonClassName}
                    onClick={() => logout()}
                    pending={isLoggingOut}
                    aria-label={t("sidebar.logout")}
                  >
                    <LogOut className="h-3.5 w-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top" className="text-xs">
                  {t("sidebar.logout")}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        </div>
      </div>
      {runningRelease && <LazyWhatsNewDialog release={runningRelease} open={runningNotesOpen} onOpenChange={setRunningNotesOpen} />}
    </div>
  )
}
