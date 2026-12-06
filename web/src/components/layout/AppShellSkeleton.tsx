/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { PaletteTrigger } from "@/components/command-palette/PaletteTrigger"
import { BrandLogo, ThemeLogo } from "@/components/layout/HeaderBrand"
import { HeaderInstanceTitle } from "@/components/layout/HeaderInstanceTitle"
import { IncognitoToggle } from "@/components/layout/IncognitoToggle"
import { MobileClientsTabPlaceholder } from "@/components/layout/MobileClientsTab"
import { useSetPageHeaderSlot, useSetPageHeaderUtilitySlot } from "@/components/layout/page-header-slot"
import { PageHeaderSlotProvider } from "@/components/layout/PageHeaderSlotProvider"
import { phoneTabClassName, phoneTabStateClassName, sidebarIconOnlyRowClassName, sidebarRowClassName, sidebarRowStateClassName } from "@/components/layout/shell-classes"
import { SidebarMark } from "@/components/layout/Sidebar"
import { SidebarNoInstances } from "@/components/layout/SidebarNoInstances"
import { UnifiedScopeDropdownSection } from "@/components/layout/UnifiedScopeDropdownSection"
import { SupportButtonPlaceholder } from "@/components/support/SupportButton"
import { TableActionsPlaceholder } from "@/components/torrents/TableActionsPlaceholder"
import { BetaBadge } from "@/components/transfers/BetaBadge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { TruncatedText } from "@/components/ui/truncated-text"
import { LayoutRouteProvider, useLayoutRoute } from "@/contexts/LayoutRouteContext"
import { BELOW_LG_QUERY, useMediaQuery } from "@/hooks/useMediaQuery"
import { usePersistedCompactViewState } from "@/hooks/usePersistedCompactViewState"
import { usePersistedFilterSidebarState } from "@/hooks/usePersistedFilterSidebarState"
import { usePersistedSidebarHidden, usePersistedSidebarIconOnly } from "@/hooks/usePersistedSidebarState"
import { usePersistedUnifiedInstanceFilter } from "@/hooks/usePersistedUnifiedInstanceFilter"
import { readCachedInstances, readCachedSupporter } from "@/lib/boot-cache"
import { getVersionLabel } from "@/lib/build-info"
import { demoLinks, isDemo } from "@/lib/demo"
import { ALL_INSTANCES_ID, instanceInitials, normalizeUnifiedInstanceIds } from "@/lib/instances"
import { trackShellSkeleton, useLoadingWait } from "@/lib/loading-handoff"
import { cn } from "@/lib/utils"
import type { InstanceResponse } from "@/types"
import { ChartColumn, Code, Cog, Copyright, Ellipsis, FileEdit, FunnelPlus, FunnelX, Globe, Home, Info, ListTodo, LogOut, Menu, Palette, PanelLeftClose, PanelLeftDashed, PanelLeftOpen, Plus, Search, type LucideIcon } from "lucide-react"
import { useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { isInstancePage, isMorePage, NAV_ITEMS } from "./navigation"

interface AppShellSkeletonProps {
  pathname?: string
  search?: Record<string, unknown>
  children?: ReactNode
}

export function AppShellSkeleton(props: AppShellSkeletonProps) {
  return (
    <LayoutRouteProvider>
      <PageHeaderSlotProvider>
        <ShellSkeleton {...props} />
      </PageHeaderSlotProvider>
    </LayoutRouteProvider>
  )
}

const noop = () => {}

function HeaderIcon({ icon: Icon, muted = false }: { icon: LucideIcon; muted?: boolean }) {
  return (
    <div className={cn("grid size-9 shrink-0 place-items-center", muted && "text-muted-foreground")}>
      <Icon className="size-4" />
    </div>
  )
}

function SidebarRow({ icon, active, iconOnly, wide = false, children }: { icon: ReactNode; active: boolean; iconOnly: boolean; wide?: boolean; children: ReactNode }) {
  return (
    <div className={cn(sidebarRowClassName, iconOnly && sidebarIconOnlyRowClassName, sidebarRowStateClassName(active))}>
      {icon}
      <span className={cn("flex min-w-0 flex-1 items-center gap-3 whitespace-nowrap", iconOnly && "shrink-0 opacity-0", iconOnly && (wide ? "min-w-45" : "min-w-44"))}>{children}</span>
    </div>
  )
}

function SidebarButton({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <div className="grid size-7 shrink-0 place-items-center text-sidebar-foreground/50">
      <Icon className="size-4" />
    </div>
  )
}

interface SidebarSkeletonProps {
  pathname: string
  search?: Record<string, unknown>
  instances: InstanceResponse[] | undefined
  iconOnly: boolean
  barHeight: string
}

function SidebarInstances({ pathname, instances, iconOnly }: Pick<SidebarSkeletonProps, "pathname" | "instances" | "iconOnly">) {
  const { t } = useTranslation("common")
  const [savedUnifiedIds] = usePersistedUnifiedInstanceFilter()
  const active = instances?.filter((instance) => instance.isActive) ?? []
  const activeIds = active.map((instance) => instance.id)
  const unifiedIds = normalizeUnifiedInstanceIds(savedUnifiedIds, activeIds)
  const initials = instanceInitials(active.map((instance) => instance.name))
  const onAllInstances = pathname === "/instances" || pathname === "/instances/"

  return (
    <div className={cn("mt-1 space-y-0.5 short:space-y-px", !iconOnly && "pr-1", active.length > 1 ? "min-h-24" : "shrink-0")}>
      {active.length > 1 && (
        <>
          {iconOnly ? (
            <SidebarRow iconOnly active={onAllInstances} icon={<SidebarMark instanceId={ALL_INSTANCES_ID} autoLetters="" iconOnly isActive={onAllInstances} />}>{t("unifiedScope.unified")}</SidebarRow>
          ) : (
            <UnifiedScopeDropdownSection
              activeInstances={active}
              effectiveUnifiedInstanceIds={unifiedIds.length > 0 ? unifiedIds : activeIds}
              isAllInstancesRoute={onAllInstances}
              onResetUnifiedScope={noop}
              onToggleUnifiedScopeInstance={noop}
              scopeKeyPrefix="skeleton-scope"
              variant="sidebar"
              enterAnimation={false}
            />
          )}
          <div className="my-1 h-px shrink-0 bg-border" />
        </>
      )}
      {active.map((instance, index) => {
        const current = pathname === `/instances/${instance.id}` || pathname.startsWith(`/instances/${instance.id}/`)
        return (
          <SidebarRow
            key={instance.id}
            iconOnly={iconOnly}
            active={current}
            icon={<SidebarMark instanceId={instance.id} autoLetters={initials[index]} iconOnly={iconOnly} isActive={current} problem={!instance.connected} />}
          >
            <TruncatedText className="max-w-36" openOnTap={false}>{instance.name}</TruncatedText>
          </SidebarRow>
        )
      })}
      {active.length === 0 && <SidebarNoInstances pending={instances === undefined} hasInstances={(instances?.length ?? 0) > 0} iconOnly={iconOnly} />}
    </div>
  )
}

function SidebarSkeleton({ pathname, search, instances, iconOnly, barHeight }: SidebarSkeletonProps) {
  const { t } = useTranslation("common")

  return (
    <div className={cn("hidden shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar lg:flex", iconOnly ? "w-16" : "w-64")}>
      <div className={cn("flex shrink-0 items-center pr-4.5 pl-6", barHeight)}>
        {!iconOnly && (
          <div className="flex min-w-0 flex-1 items-center overflow-hidden text-lg font-semibold whitespace-nowrap text-sidebar-foreground">
            <span className="flex items-center gap-2">
              <ThemeLogo />
              qui
            </span>
          </div>
        )}
        <div className="-ml-1.5 flex shrink-0 items-center gap-0.5">
          {!iconOnly && <SidebarButton icon={PanelLeftDashed} />}
          <SidebarButton icon={iconOnly ? PanelLeftOpen : PanelLeftClose} />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-3">
        <div className="space-y-0.5 short:space-y-px">
          {!isDemo && NAV_ITEMS.map((item) => (
            <SidebarRow
              key={item.id}
              wide
              iconOnly={iconOnly}
              active={item.isActive ? item.isActive(pathname, search) : pathname === item.href}
              icon={<item.icon className="size-4 shrink-0" />}
            >
              {t(item.titleKey)}
              {item.id === "transfers" && <BetaBadge />}
            </SidebarRow>
          ))}
          {isDemo && demoLinks.map((link) => (
            <SidebarRow key={link.href} wide iconOnly={iconOnly} active={false} icon={<link.icon className="size-4 shrink-0" />}>{t(link.labelKey)}</SidebarRow>
          ))}
        </div>
        <div className="my-2 h-px shrink-0 bg-border short:my-1.5" />
        {!iconOnly && <p className="shrink-0 overflow-hidden px-3 text-xs font-semibold tracking-wider whitespace-nowrap text-sidebar-foreground/70 uppercase">{t("sidebar.instances")}</p>}
        <SidebarInstances pathname={pathname} instances={instances} iconOnly={iconOnly} />
      </div>
      <div className="shrink-0 px-3 pt-1.5 pb-2">
        <div className="mb-1.5 h-px bg-border" />
        <div className={cn("relative flex items-center justify-between pl-3", iconOnly && "w-58")}>
          <div className={cn("flex min-w-0 flex-col gap-1 text-10 whitespace-nowrap text-sidebar-foreground/40", iconOnly && "opacity-0")}>
            <span className="w-fit font-medium whitespace-normal text-sidebar-foreground/50 [overflow-wrap:anywhere]">{t("sidebar.version", { version: getVersionLabel() })}</span>
            <div className="flex items-center gap-1">
              <Copyright className="size-2.5" />
              <span>{new Date().getFullYear()} autobrr</span>
            </div>
          </div>
          {iconOnly && <div className="absolute left-2 grid size-6 place-items-center text-sidebar-foreground/40"><Ellipsis className="size-4" /></div>}
          <div className={cn("flex shrink-0 items-center gap-0.5", iconOnly && "opacity-0")}>
            {[Globe, Code, ...(isDemo ? [] : [LogOut])].map((Icon, button) => (
              <div key={button} className="grid size-6 place-items-center text-sidebar-foreground/40"><Icon className="size-4" /></div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

interface InstanceHeaderProps {
  instanceId: number
  controls: boolean
  instances: InstanceResponse[] | undefined
  search?: Record<string, unknown>
  dense: boolean
  brand: ReactNode
  brandClassName?: string
  actions: ReactNode
}

function InstanceHeader({ instanceId, controls, instances, search, dense, brand, brandClassName, actions }: InstanceHeaderProps) {
  const { t } = useTranslation("common")
  const [savedUnifiedIds] = usePersistedUnifiedInstanceFilter()
  const [filtersCollapsed] = usePersistedFilterSidebarState(false)
  const active = instances?.filter((instance) => instance.isActive) ?? []
  const activeIds = active.map((instance) => instance.id)
  const savedIds = normalizeUnifiedInstanceIds(savedUnifiedIds, activeIds)
  const unifiedIds = savedIds.length > 0 ? savedIds : activeIds
  const unified = instanceId === ALL_INSTANCES_ID
  const name = unified ? (active.length > 1 ? t("header.unified") : (active[0]?.name ?? null)) : (instances?.find((instance) => instance.id === instanceId)?.name ?? null)
  const manages = unified ? unifiedIds.some((id) => id > 0) : instanceId > 0
  const rowHeight = dense ? "h-10 lg:h-auto" : "h-12 lg:h-auto"
  const wideRowHeight = dense ? "sm:h-10 lg:h-auto" : "sm:h-12 lg:h-auto"

  return (
    <div className={cn("@container/header hidden shrink-0 flex-wrap items-start justify-between border-b py-2 pr-4 pl-2 md:flex md:pl-4 lg:flex-nowrap lg:items-center lg:py-0 lg:pl-2", dense ? "lg:h-12" : "lg:h-16")}>
      {brand && (
        <div className={cn("order-1 mr-2 flex items-center gap-2 lg:order-none", brandClassName, rowHeight)}>
          {brand}
          <HeaderInstanceTitle
            instanceName={name}
            activeInstances={active}
            selectedInstanceId={instanceId}
            isAllInstancesRoute={unified}
            effectiveUnifiedInstanceIds={unifiedIds}
            onResetUnifiedScope={noop}
            onToggleUnifiedScopeInstance={noop}
          />
        </div>
      )}
      {controls ? (
        <>
          <div className={cn("order-2 hidden items-center gap-2 md:flex lg:order-none lg:ml-2", rowHeight)}>
            {[filtersCollapsed ? FunnelPlus : FunnelX, ...(manages ? [Plus, FileEdit, ListTodo, Cog] : [])].map((Icon, button) => (
              <Button key={button} variant="outline" size="icon" className="hidden md:inline-flex"><Icon /></Button>
            ))}
          </div>
          <div className={cn("flex min-w-0 flex-1 items-center gap-2 sm:order-3 lg:order-none", wideRowHeight)}>
            <div className="mr-2 flex min-w-0 flex-1 items-center justify-end gap-2">
              <div className="relative hidden w-full max-w-md min-w-20 md:block md:w-72">
                <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input readOnly value={typeof search?.q === "string" ? search.q : ""} placeholder={t("header.searchTorrents")} className="w-full pr-9 pl-9 text-xs" />
                <div className="absolute top-1/2 right-2 flex -translate-y-1/2 items-center gap-1">
                  <span className="hidden p-1 sm:block"><Info className="size-3.5 text-muted-foreground" /></span>
                </div>
              </div>
              <TableActionsPlaceholder instanceId={instanceId} className="flex" />
            </div>
          </div>
        </>
      ) : (
        <div className="hidden min-w-0 flex-1 items-center gap-3 md:flex lg:first:ml-4" />
      )}
      <div className={cn("flex shrink-0 items-center gap-1 sm:order-4 lg:order-none", wideRowHeight)}>
        {!controls && (
          <>
            <PaletteTrigger className="mr-1" />
            <IncognitoToggle variant="ghost" />
          </>
        )}
        {actions}
      </div>
    </div>
  )
}

function ShellSkeleton({ pathname = "", search, children }: AppShellSkeletonProps) {
  const { t } = useTranslation("common")
  const setPageHeaderSlot = useSetPageHeaderSlot()
  const setPageUtilitySlot = useSetPageHeaderUtilitySlot()
  const { instanceId, showInstanceControls } = useLayoutRoute().state
  const [sidebarIconOnly] = usePersistedSidebarIconOnly()
  const [sidebarHidden] = usePersistedSidebarHidden()
  const { viewMode } = usePersistedCompactViewState("desktop")
  const sidebarDocks = !useMediaQuery(BELOW_LG_QUERY)
  const [instances] = useState(readCachedInstances)
  const [supporter] = useState(() => readCachedSupporter() === true)
  const loadingWait = useLoadingWait()
  const barHeight = viewMode === "dense" ? "h-12" : "h-16"
  const phoneTabs = [
    { icon: Home, label: t("mobileNav.dashboard"), active: pathname === "/dashboard", shown: !isDemo },
    { icon: ChartColumn, label: t("mobileNav.statistics"), active: pathname === "/statistics", shown: !isDemo },
    { icon: Search, label: t("mobileNav.find"), active: false, shown: true },
  ]
  const brand = (!sidebarDocks || sidebarHidden || sidebarIconOnly) && (
    <>
      {sidebarDocks && sidebarHidden && <HeaderIcon muted icon={PanelLeftOpen} />}
      <BrandLogo />
    </>
  )
  const brandClassName = sidebarDocks && !sidebarHidden ? "ml-2" : undefined
  const actions = (
    <>
      <SupportButtonPlaceholder supporter={supporter} />
      <HeaderIcon icon={Palette} />
    </>
  )

  return (
    <div ref={trackShellSkeleton} role="status" aria-busy="true" className="flex h-[calc(100dvh-var(--app-inset-top))] bg-background md:pt-(--app-fade-gap)">
      <span className="sr-only">{t("mobileNav.loading")}</span>
      <div {...loadingWait} aria-hidden="true" inert className="flex min-w-0 flex-1 animate-appear">
        {!sidebarHidden && <SidebarSkeleton pathname={pathname} search={search} instances={instances} iconOnly={sidebarIconOnly} barHeight={barHeight} />}
        <div className="flex min-w-0 flex-1 flex-col">
          {instanceId === null ? (
            <div className={cn("@container/header hidden shrink-0 flex-nowrap items-center justify-between gap-3 border-b px-4 md:flex lg:pr-6 lg:pl-2 sideways:hidden", barHeight)}>
              {brand && (
                <div className={cn("flex shrink-0 items-center gap-2", brandClassName)}>
                  {brand}
                  <div className="ml-1 h-5 w-px bg-border" />
                </div>
              )}
              <div ref={setPageHeaderSlot} className="hidden min-w-0 flex-1 items-center gap-3 md:flex lg:first:ml-4" />
              <div className="flex shrink-0 items-center gap-1">
                <PaletteTrigger className="mr-1" />
                <div ref={setPageUtilitySlot} className="peer flex items-center gap-1 empty:hidden" />
                <div aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-border peer-empty:hidden" />
                <IncognitoToggle variant="ghost" />
                {actions}
              </div>
            </div>
          ) : (
            <InstanceHeader
              instanceId={instanceId}
              controls={showInstanceControls}
              instances={instances}
              search={search}
              dense={viewMode === "dense"}
              brand={brand}
              brandClassName={brandClassName}
              actions={actions}
            />
          )}
          <div className={cn("min-h-0 flex-1 overflow-hidden", isInstancePage(pathname) ? "max-md:pt-(--app-fade-gap)" : "max-md:pt-(--app-page-gap)")}>
            {children}
          </div>
          <div className="shrink-0 border-t border-border/50 lg:hidden" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
            <div className="flex h-16 items-center justify-around">
              {phoneTabs.filter((tab) => tab.shown).map((tab) => (
                <div key={tab.label} className={cn(phoneTabClassName, phoneTabStateClassName(tab.active))}>
                  <tab.icon className="size-5" />
                  <span className="max-w-full truncate">{tab.label}</span>
                </div>
              ))}
              <MobileClientsTabPlaceholder instances={instances} pathname={pathname} />
              <div className={cn(phoneTabClassName, phoneTabStateClassName(isMorePage(pathname)))}>
                <Menu className="size-5" />
                <span className="max-w-full truncate">{t("mobileNav.more")}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
