/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { FormPlaceholder, LinePlaceholder, ListPlaceholder } from "@/components/kit/Placeholder"
import { Section } from "@/components/kit/Section"
import { shellSkeletonAge } from "@/components/layout/loading-handoff"
import { Page } from "@/components/layout/Page"
import { SectionedPage } from "@/components/layout/SectionedPage"
import { useShownSectionTitle } from "@/components/layout/shown-section"
import { Skeleton } from "@/components/ui/skeleton"
import { useRouteTitle } from "@/hooks/useTabTitle"
import { useMatch, useRouter, useRouterState, useSearch, type AnyRoute } from "@tanstack/react-router"
import { useState, type ComponentProps, type CSSProperties, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

const loadingAge = (): CSSProperties & Record<"--loading-age", string> => ({ "--loading-age": `${shellSkeletonAge()}ms` })

function Aged({ children }: { children: ReactNode }) {
  const [style] = useState(loadingAge)
  return <span className="contents" style={style}>{children}</span>
}

export function PendingStatus({ children }: { children: ReactNode }) {
  const { t } = useTranslation("common")
  const [style] = useState(loadingAge)
  return (
    <div role="status" aria-busy="true" className="contents" style={style}>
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

export function PendingPage({ title, description, controls, children, ...page }: Partial<ComponentProps<typeof Page>>) {
  const routeTitle = useRouteTitle()
  return (
    <PendingStatus>
      <Page title={title ?? routeTitle ?? <Aged><LinePlaceholder className="h-5 w-32" /></Aged>} description={description && <Aged>{description}</Aged>} controls={controls && <Aged>{controls}</Aged>} {...page}>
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
