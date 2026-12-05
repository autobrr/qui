/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useQuery } from "@tanstack/react-query"
import { Download, Info, RefreshCw } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { type Fact, Facts } from "@/components/kit/Facts"
import { Section } from "@/components/kit/Section"
import { ProblemReportsSetting } from "@/components/problem-reports/ProblemReportsSetting"
import { InstallUpdateButton } from "@/components/settings/InstallUpdateButton"
import { RestartButton } from "@/components/settings/RestartButton"
import { RestartOverlay } from "@/components/settings/RestartOverlay"
import { applicationInfoQuery } from "@/components/settings/settings-queries"
import { UpdateChannelSettings } from "@/components/settings/UpdateChannelSettings"
import { useUpdateGuidance } from "@/components/settings/update-guidance"
import { SupportSettings } from "@/components/support/SupportSettings"
import { Button } from "@/components/ui/button"
import { LazyWhatsNewDialog } from "@/components/whats-new/LazyWhatsNewDialog"
import { WhatsNewIcon } from "@/components/whats-new/WhatsNewIcon"
import { warmWhatsNew } from "@/components/whats-new/warm"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useRunningRelease } from "@/hooks/useRunningRelease"
import { useSelfUpdate } from "@/hooks/useSelfUpdate"
import { APIError, api } from "@/lib/api"
import { formatRelativeTime } from "@/lib/dateTimeUtils"
import { cn, formatDuration } from "@/lib/utils"
import type { User } from "@/types"

function isDevVersion(version?: string): boolean {
  const value = version?.trim().toLowerCase() || ""
  return value === "0.0.0-dev" || value.includes("dev") || value === "main"
}

function noCheckSucceeded(error: unknown): boolean {
  return error instanceof APIError && error.status === 503
}

function formatSessionAuth(user: User | undefined): string {
  if (!user) return "—"
  const method = user.auth_method?.trim() || "builtin"
  const username = user.username?.trim()
  return username ? `${method} (${username})` : method
}

export function ApplicationInfoPanel({ openWhatsNew, onWhatsNewOpened }: { openWhatsNew?: "newest" | "running"; onWhatsNewOpened: () => void }) {
  const { t } = useTranslation("settings")
  const { formatISOTimestamp, formatTimestamp } = useDateTimeFormatters()
  const appInfoQuery = useQuery(applicationInfoQuery)
  const currentUserQuery = useQuery({
    queryKey: ["auth-me", "application-tab"],
    queryFn: () => api.checkAuth(),
    staleTime: 60 * 1000,
  })
  const latestVersionQuery = useQuery({
    queryKey: ["latest-version", "update-check"],
    queryFn: () => api.getUpdateCheck(),
    staleTime: 5 * 60 * 1000,
    refetchInterval: 2 * 60 * 1000,
    retry: (failureCount, error) => !noCheckSucceeded(error) && failureCount < 3,
  })
  const bannerQuery = useQuery({ queryKey: ["latest-version"], queryFn: () => api.getLatestVersion(), enabled: false })
  const bannerIsNewer = bannerQuery.data && bannerQuery.dataUpdatedAt > latestVersionQuery.dataUpdatedAt
  const latest = bannerIsNewer ? bannerQuery.data : latestVersionQuery.data
  const { query: whatsNewQuery, release: running, dismissPrompt } = useRunningRelease()
  const updateKnown = !latestVersionQuery.isPending

  const selfUpdate = useSelfUpdate()
  const { setConfirmOpen } = selfUpdate
  const { guidance, howTo } = useUpdateGuidance(selfUpdate)

  const [shownNotes, setShownNotes] = useState<"update" | "running" | null>(null)
  const closeNotes = (open: boolean) => {
    if (!open) setShownNotes(null)
  }
  const showRunningNotes = () => {
    setShownNotes("running")
    dismissPrompt()
  }

  useEffect(() => {
    if (!openWhatsNew) return
    const notes = openWhatsNew === "running" ? running && "running" : latest ? "update" : running && updateKnown ? "running" : null
    if (!notes) return
    setShownNotes(notes)
    if (notes === "running") dismissPrompt()
    onWhatsNewOpened()
  }, [openWhatsNew, latest, running, updateKnown, onWhatsNewOpened, dismissPrompt])

  const info = appInfoQuery.data
  warmWhatsNew((latest ?? running)?.body)
  const refreshing = appInfoQuery.isFetching || latestVersionQuery.isFetching || whatsNewQuery.isFetching || currentUserQuery.isFetching
  const refresh = () => {
    void appInfoQuery.refetch()
    void latestVersionQuery.refetch()
    void whatsNewQuery.refetch()
    void currentUserQuery.refetch()
  }

  const installButton = (className: string) => latest && (
    <InstallUpdateButton selfUpdate={selfUpdate} release={latest} className={className} onShowNotes={() => setShownNotes("update")} />
  )

  const updateFact = (): Fact => {
    const action = latest && (
      <>
        <Button variant="ghost" size="sm" onClick={() => setShownNotes("update")}>
          <WhatsNewIcon />
          {t("application.update.notesFor", { version: latest.tag_name })}
        </Button>
        {installButton("")}
      </>
    )
    const status = (value: string, hint?: string): Fact => ({ label: t("application.build.updateStatus"), value, hint, action })
    if (!info?.checkForUpdates) return status(t("application.build.statuses.disabled"))
    if (isDevVersion(info.version)) return status(t("application.build.statuses.devBuild"))
    if (latestVersionQuery.isPending) return status(t("application.build.statuses.checking"))
    if (latestVersionQuery.isError) {
      return status(
        t("application.build.statuses.couldNotCheck"),
        noCheckSucceeded(latestVersionQuery.error) ? t("application.build.statuses.couldNotCheckDetail") : t("application.build.statuses.requestFailedDetail")
      )
    }
    if (latest) return { label: t("application.build.availableUpdate"), value: latest.tag_name, mono: true, hint: howTo && guidance?.reason, action }
    return status(t("application.build.statuses.upToDate"))
  }

  const lastCheckedFact = (): Fact[] => {
    if (!info?.checkForUpdates || isDevVersion(info.version)) return []
    const checkedAt = latestVersionQuery.dataUpdatedAt / 1000
    return [{
      label: t("application.build.lastChecked"),
      value: checkedAt > 0 ? formatTimestamp(checkedAt) : t("application.build.statuses.notCheckedYet"),
      hint: checkedAt > 0 && formatRelativeTime(checkedAt),
    }]
  }

  const buildFacts = (): Fact[] => {
    if (!info) return []
    const buildDate = info.buildDate?.trim()
    return [
      {
        label: t("application.build.version"),
        value: info.version || "—",
        mono: true,
        copy: info.version,
        action: running && (
          <Button variant="ghost" size="sm" onClick={showRunningNotes}>
            <WhatsNewIcon />
            {t("common:updateBanner.whatsNew")}
          </Button>
        ),
      },
      { label: t("application.build.commit"), value: info.commitShort || info.commit || "—", mono: true, copy: info.commit },
      {
        label: t("application.build.buildDate"),
        value: buildDate ? formatISOTimestamp(buildDate) : "—",
        hint: buildDate && formatRelativeTime(buildDate),
      },
      updateFact(),
      ...lastCheckedFact(),
    ]
  }

  return (
    <>
      <Section
        title={t("application.build.title")}
        description={t("application.build.description")}
        queries={[appInfoQuery]}
        loadingShape="facts"
        actions={appInfoQuery.isLoadingError ? installButton("") : (
          <>
            <RestartButton />
            <Button variant="outline" size="sm" disabled={refreshing} onClick={refresh}>
              <RefreshCw className={cn(refreshing && "animate-spin")} />
              {t("application.build.refresh")}
            </Button>
          </>
        )}
      >
        <Facts items={buildFacts()} />
        <ProblemReportsSetting />
      </Section>

      <UpdateChannelSettings />

      <SupportSettings />

      {!appInfoQuery.isLoadingError && (
        <>
          <Section title={t("application.runtime.title")} description={t("application.runtime.description")} queries={[appInfoQuery]} loadingShape="facts">
            {info && <Facts
              items={[
                {
                  label: t("application.runtime.uptime"),
                  value: <LiveUptime seconds={info.uptimeSeconds} since={appInfoQuery.dataUpdatedAt} />,
                },
                { label: t("application.runtime.runtime"), value: `${info.goVersion} · ${info.goOS}/${info.goArch}`, mono: true },
                { label: t("application.runtime.bindAddress"), value: `${info.host}:${info.port}${info.baseUrl}`, mono: true },
              ]}
            />}
          </Section>

          <Section title={t("application.auth.title")} description={t("application.auth.description")} queries={[appInfoQuery, currentUserQuery]} loadingShape="facts">
            {info && <Facts
              items={[
                { label: t("application.auth.currentSessionAuth"), value: formatSessionAuth(currentUserQuery.data), mono: true },
                { label: t("application.auth.oidcEnabled"), value: info.oidcEnabled ? t("application.auth.yes") : t("application.auth.no") },
                { label: t("application.auth.builtInLoginEnabled"), value: info.builtInLoginEnabled ? t("application.auth.yes") : t("application.auth.no") },
                { label: t("application.auth.oidcIssuerHost"), value: info.oidcIssuerHost || "—", mono: true },
              ]}
            />}
          </Section>

          <Section title={t("application.storage.title")} description={t("application.storage.description")} queries={[appInfoQuery]} loadingShape="facts">
            {info && <Facts
              items={[
                {
                  label: t("application.storage.database"),
                  value: info.database.target ? `${info.database.engine} (${info.database.target})` : info.database.engine,
                  mono: true,
                  copy: info.database.target,
                },
                { label: t("application.storage.configDir"), value: info.configDir || "—", mono: true, copy: info.configDir },
                { label: t("application.storage.dataDir"), value: info.dataDir || "—", mono: true, copy: info.dataDir },
              ]}
            />}
          </Section>
        </>
      )}

      {latest && (
        <LazyWhatsNewDialog
          release={latest}
          currentVersion={selfUpdate.currentVersion}
          open={shownNotes === "update"}
          onOpenChange={closeNotes}
          action={(
            <Button variant="outline" size="sm" onClick={() => { setShownNotes(null); setConfirmOpen(true) }}>
              {howTo ? <Info /> : <Download />}
              {howTo ? t("application.update.howTo") : t("application.update.button")}
            </Button>
          )}
        />
      )}
      {running && <LazyWhatsNewDialog release={running} open={shownNotes === "running"} onOpenChange={closeNotes} />}
      <RestartOverlay state={selfUpdate.overlay} update={selfUpdate.update} />
    </>
  )
}

function LiveUptime({ seconds, since }: { seconds: number; since: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const elapsed = Math.max(0, Math.floor((now - since) / 1000))
  return <span className="tabular-nums">{formatDuration(Math.max(0, seconds) + elapsed)}</span>
}
