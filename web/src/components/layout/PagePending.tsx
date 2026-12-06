/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { FormPlaceholder, LinePlaceholder, ListPlaceholder } from "@/components/kit/Placeholder"
import { Section } from "@/components/kit/Section"
import { Page } from "@/components/layout/Page"
import { SectionedPage } from "@/components/layout/SectionedPage"
import { useShownSectionTitle } from "@/components/layout/shown-section"
import { Skeleton } from "@/components/ui/skeleton"
import { useRouteTitle } from "@/hooks/useTabTitle"
import { trackPageLoader, useLoadingWait } from "@/lib/loading-handoff"
import { useMatch, useRouter, useRouterState, useSearch, type AnyRoute } from "@tanstack/react-router"
import type { ComponentProps, ReactNode } from "react"
import { useTranslation } from "react-i18next"

function Aged({ children }: { children: ReactNode }) {
  return <span {...useLoadingWait()} className="contents">{children}</span>
}

export function PendingStatus({ children }: { children: ReactNode }) {
  const { t } = useTranslation("common")
  return (
    <div ref={trackPageLoader} role="status" aria-busy="true" className="contents" style={useLoadingWait().style}>
      <span className="sr-only">{t("mobileNav.loading")}</span>
      {children}
    </div>
  )
}

type PanelShape = "form" | "list"

interface PanelPlaceholderProps {
  shape?: PanelShape
  description?: ReactNode
  children?: ReactNode
}

export function PanelPlaceholder({ shape = "form", description = <LinePlaceholder className="h-3.5 w-72" />, children }: PanelPlaceholderProps) {
  const shownTitle = useShownSectionTitle()
  return (
    <Section title={shownTitle ?? <Skeleton className="h-4 w-40" />} description={description}>
      {children ?? (shape === "form" ? <FormPlaceholder /> : <ListPlaceholder />)}
    </Section>
  )
}

export function PendingPage({ title, description, controls, utilityControls, children, ...page }: Partial<ComponentProps<typeof Page>>) {
  const routeTitle = useRouteTitle()
  const agedUtilityControls = utilityControls
    ? typeof utilityControls === "function"
      ? (variant: "ghost" | "outline") => <Aged>{utilityControls(variant)}</Aged>
      : <Aged>{utilityControls}</Aged>
    : undefined
  return (
    <PendingStatus>
      <Page
        title={title ?? routeTitle ?? <Aged><LinePlaceholder className="h-5 w-32" /></Aged>}
        description={description && <Aged>{description}</Aged>}
        controls={controls && <Aged>{controls}</Aged>}
        utilityControls={agedUtilityControls}
        {...page}
      >
        {children ?? <PanelPlaceholder />}
      </Page>
    </PendingStatus>
  )
}

interface PendingNavGroup {
  labelKey?: string
  tabs: readonly (string | { tab: string; hintKey?: string })[]
}

interface SectionedPagePendingProps {
  groups: readonly PendingNavGroup[]
  defaultSection: string
  description?: ReactNode
  badge?: ReactNode
  shape?: PanelShape
  panel?: ReactNode
}

const noop = () => {}

export function SectionedPagePending({ groups, defaultSection, description, badge, shape, panel }: SectionedPagePendingProps) {
  const title = useRouteTitle() ?? ""
  const { tab } = useSearch({ strict: false })
  const navGroups = groups.map((group) => ({
    ...(group.labelKey !== undefined && { label: "" }),
    sections: group.tabs.map((entry) => typeof entry === "string" ? { value: entry, label: "" } : { value: entry.tab, label: "", ...(entry.hintKey !== undefined && { hint: "" }) }),
  }))
  const section = navGroups.flatMap((group) => group.sections).find((entry) => entry.value === tab)?.value

  return (
    <PendingStatus>
      <SectionedPage loading title={title} description={description} badge={badge} groups={navGroups} section={section} defaultSection={defaultSection} onSectionChange={noop}>
        {() => panel ?? <PanelPlaceholder shape={shape} />}
      </SectionedPage>
    </PendingStatus>
  )
}

export function PagePending() {
  const inShell = useMatch({ from: "/_authenticated", shouldThrow: false }) !== undefined
  return inShell ? <PendingPage /> : null
}

export function RoutePending() {
  const router = useRouter()
  const routeId = useRouterState({ select: (state) => state.matches.at(-1)?.routeId })
  const route: AnyRoute | undefined = routeId === undefined ? undefined : router.routesById[routeId]
  const Component = route?.options.pendingComponent ?? router.options.defaultPendingComponent
  return Component ? <Component /> : null
}
