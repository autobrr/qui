/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { IssueIcon, IssueLink } from "@/components/dashboard/InstanceList"
import { SizeCalculatingMark } from "@/components/dashboard/UniqueSize"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { FieldHelp } from "@/components/ui/field-help"
import { Skeleton } from "@/components/ui/skeleton"
import { TruncatedText } from "@/components/ui/truncated-text"
import {
  allTimeTransfer,
  freeShare,
  instanceHealth,
  instanceIssues,
  isFirewalled,
  isFreeShareEstimated,
  issueClass,
  isLowDisk,
  reportsFreeSpace,
  type DashboardInstanceStats
} from "@/lib/dashboard-overview"
import { resolveDashboardSizes } from "@/lib/dashboard-stream"
import { formatRatio } from "@/lib/statistics"
import { themeArea } from "@/lib/theme-areas"
import { cn, formatBytes } from "@/lib/utils"
import { Link } from "@tanstack/react-router"
import { HardDrive, ShieldAlert, Unplug } from "lucide-react"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"

function Section({ id, title, help, className, children }: { id: string; title: string; help?: string; className?: string; children: ReactNode }) {
  return (
    <Card {...themeArea("dashboard-card")} role="region" aria-labelledby={id} className={cn("@container gap-3 py-4", className)}>
      <CardHeader className="flex items-center gap-1.5 px-4 @[44rem]:px-6">
        <CardTitle id={id}>{title}</CardTitle>
        {help && <FieldHelp>{help}</FieldHelp>}
      </CardHeader>
      <CardContent className="px-4 @[44rem]:px-6">{children}</CardContent>
    </Card>
  )
}

export function NeedsAttention({ statsData, className }: { statsData: DashboardInstanceStats[]; className?: string }) {
  const { t } = useTranslation("dashboard")
  const offline = statsData.filter(d => instanceHealth(d) === "offline")
  const lowDisk = statsData.filter(d => instanceHealth(d) === "ok" && isLowDisk(d))
  const firewalled = statsData.filter(isFirewalled)
  const issues = statsData.flatMap(instanceIssues).sort((a, b) => b.count - a.count)
  const shown = offline.length + lowDisk.length + firewalled.length + issues.length
  const loading = statsData.some(d => instanceHealth(d) === "loading")
  if (shown === 0 && !loading) return null
  const item = "flex min-h-9 items-center gap-2 rounded-md px-2 py-1.5"

  return (
    <Section id="dashboard-attention" title={t("attention.title")} className={className}>
      <ul className="-mx-2 grid grid-cols-1 gap-x-4 gap-y-0.5 text-sm @[32rem]:grid-cols-2 @[56rem]:grid-cols-3" data-testid="attention-list">
        {offline.map(d => (
          <li key={`offline-${d.instance.id}`} data-tone="red">
            <Link to="/settings" search={{ tab: "instances" as const }} className={cn(item, "text-destructive hover:bg-muted")}>
              <Unplug className="size-4 shrink-0" aria-hidden="true" /><TruncatedText openOnTap={false}>{t("attention.offline", { name: d.instance.name })}</TruncatedText>
            </Link>
          </li>
        ))}
        {lowDisk.map(d => (
          <li key={`disk-${d.instance.id}`} data-tone="red">
            <Link to="/instances/$instanceId" params={{ instanceId: String(d.instance.id) }} className={cn(item, "text-destructive hover:bg-muted")}>
              <HardDrive className="size-4 shrink-0" aria-hidden="true" />
              <TruncatedText openOnTap={false}>{t("attention.lowDisk", { name: d.instance.name, free: formatBytes(d.serverState?.free_space_on_disk ?? 0) })}</TruncatedText>
            </Link>
          </li>
        ))}
        {firewalled.map(d => (
          <li key={`firewalled-${d.instance.id}`} data-tone="yellow">
            <Link to="/instances/$instanceId" params={{ instanceId: String(d.instance.id) }} search={{ modal: "connection" as const }} className={cn(item, "text-warning hover:bg-muted")}>
              <ShieldAlert className="size-4 shrink-0" aria-hidden="true" /><TruncatedText openOnTap={false}>{t("attention.firewalled", { name: d.instance.name })}</TruncatedText>
            </Link>
          </li>
        ))}
        {issues.map(issue => (
          <li key={`${issue.instanceId}-${issue.kind}`}>
            <IssueLink issue={issue} className={cn(item, "hover:bg-muted")}>
              <IssueIcon issue={issue} className="size-4" />
              <span className={cn("shrink-0 tabular-nums", issueClass(issue))}>{t(`issues.${issue.kind}`, { count: issue.count })}</span>
              <TruncatedText openOnTap={false} className="ml-auto text-muted-foreground">{issue.instanceName}</TruncatedText>
            </IssueLink>
          </li>
        ))}
        {shown === 0 && (
          <li aria-busy="true" className={item}>
            <Skeleton className="size-4 shrink-0" />
            <Skeleton className="h-3.5 w-40" />
          </li>
        )}
      </ul>
    </Section>
  )
}

export function Storage({ statsData, className }: { statsData: DashboardInstanceStats[]; className?: string }) {
  const { t } = useTranslation("dashboard")
  const rows = statsData.filter(d => instanceHealth(d) === "ok" && reportsFreeSpace(d))
  const loading = statsData.filter(d => instanceHealth(d) === "loading")
  if (rows.length + loading.length === 0) return null

  return (
    <Section id="dashboard-storage" title={t("storage.title")} help={rows.some(isFreeShareEstimated) ? t("storage.help") : undefined} className={className}>
      <ul className="grid grid-cols-1 gap-x-6 gap-y-3 @[28rem]:grid-cols-2 @[48rem]:grid-cols-3 @[70rem]:grid-cols-4">
        {rows.map(d => {
          const low = isLowDisk(d)
          return (
            <li key={d.instance.id} className="min-w-0 text-sm">
              <div className="flex justify-between gap-2 tabular-nums">
                <TruncatedText>{d.instance.name}</TruncatedText>
                <span className={cn("shrink-0", low ? "text-destructive" : "text-muted-foreground")}>{t("storage.free", { size: formatBytes(d.serverState?.free_space_on_disk ?? 0) })}</span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div className={cn("h-full rounded-full", low ? "bg-destructive" : "bg-foreground/45")} style={{ width: `${(1 - (freeShare(d) ?? 1)) * 100}%` }} />
              </div>
            </li>
          )
        })}
        {loading.map(d => (
          <li key={d.instance.id} aria-busy="true">
            <div className="flex h-5 items-center justify-between gap-2">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-3.5 w-16" />
            </div>
            <Skeleton className="mt-1 h-1.5 rounded-full" />
          </li>
        ))}
      </ul>
    </Section>
  )
}

export function Library({ statsData, className }: { statsData: DashboardInstanceStats[]; className?: string }) {
  const { t, i18n } = useTranslation("dashboard")
  const sizes = resolveDashboardSizes(statsData.map(d => d.stats))
  const torrents = statsData.reduce((sum, d) => sum + (d.torrentCounts?.total ?? 0), 0)
  const connected = statsData.filter(d => d.instance.connected).length
  const allTime = allTimeTransfer(statsData)
  const waiting = statsData.every(d => instanceHealth(d) === "loading")
  const values: Array<{ key: string; label: string; value: string; calculating?: boolean }> = [
    { key: "torrents", label: t("library.torrents"), value: torrents.toLocaleString(i18n.resolvedLanguage ?? i18n.language) },
    { key: "instances", label: t("library.instances"), value: `${connected}/${statsData.length}` },
    { key: "total", label: t("library.totalSize"), value: formatBytes(sizes.totalSize), calculating: sizes.calculating },
    { key: "seeding", label: t("library.seedingSize"), value: formatBytes(sizes.seedingSize), calculating: sizes.calculating },
  ]

  return (
    <Section id="dashboard-library" title={t("library.title")} className={className}>
      <div className="flex flex-col gap-3 @[50rem]:flex-row @[50rem]:items-center @[50rem]:gap-6">
        <dl aria-busy={waiting} className="grid grid-cols-2 gap-x-4 gap-y-2.5 @[28rem]:grid-cols-4 @[50rem]:flex-1">
          {values.map(({ key, label, value, calculating }) => (
            <div key={key} data-testid={`library-${key}`} className="min-w-0">
              <dd className="truncate text-lg font-semibold tabular-nums tracking-tight">{waiting ? <Skeleton className="my-1 h-5 w-16" /> : value}</dd>
              <dt className="truncate text-xs text-muted-foreground">{label}{calculating && <> <SizeCalculatingMark /></>}</dt>
            </div>
          ))}
        </dl>
        <div className="border-t pt-3 @[50rem]:min-w-72 @[50rem]:border-t-0 @[50rem]:border-l @[50rem]:pt-0 @[50rem]:pl-6" data-testid="library-all-time">
          <div className="text-xs font-medium text-muted-foreground">{t("library.allTime")}</div>
          <dl aria-busy={waiting} className="mt-1 grid grid-cols-3 gap-2">
            {[
              { key: "uploaded", label: t("library.uploaded"), value: formatBytes(allTime.uploaded) },
              { key: "downloaded", label: t("library.downloaded"), value: formatBytes(allTime.downloaded) },
              { key: "ratio", label: t("library.ratio"), value: formatRatio(allTime) ?? "–" },
            ].map(({ key, label, value }) => (
              <div key={key} className="min-w-0">
                <dd className="truncate text-sm font-semibold tabular-nums">{waiting ? <Skeleton className="my-0.5 h-4 w-14" /> : value}</dd>
                <dt className="truncate text-xs text-muted-foreground">{label}</dt>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </Section>
  )
}
