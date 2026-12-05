/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useQuery } from "@tanstack/react-query"
import { ChevronDown, Clock, Pause, Zap } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { activityJobs, type ActivityJob } from "@/components/indexers/activity-jobs"
import { Facts } from "@/components/kit/Facts"
import { ResourceList, type ResourceRow } from "@/components/kit/ResourceList"
import { Section } from "@/components/kit/Section"
import { Button } from "@/components/ui/button"
import { useActivityStream } from "@/contexts/SyncStreamContext"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { api } from "@/lib/api"
import { formatRelativeTime } from "@/lib/dateTimeUtils"
import { useIncognito } from "@/lib/incognito"
import { indexerWaitText } from "@/lib/indexer-wait"
import { cn, formatCount } from "@/lib/utils"
import type { IndexerCooldownStatus } from "@/types"

const QUEUE_SHOWN = 10

type ActivityItem =
  | { kind: "running" | "queued"; job: ActivityJob }
  | { kind: "cooldown"; cooldown: IndexerCooldownStatus }

export function IndexerActivityPanel() {
  const { t } = useTranslation("settings")
  const { formatISOTimestamp, formatTimeOnly } = useDateTimeFormatters()
  const [showAll, setShowAll] = useState(false)
  const incognito = useIncognito()
  useActivityStream(true)
  const query = useQuery({
    queryKey: ["indexer-activity"],
    queryFn: () => api.getIndexerActivityStatus(),
    refetchInterval: false,
  })

  const scheduler = query.data?.scheduler
  const jobs = activityJobs(scheduler)
  const queued = jobs.filter((job) => job.running.length === 0)
  const items: ActivityItem[] = [
    ...jobs.filter((job) => job.running.length > 0).map((job) => ({ kind: "running" as const, job })),
    ...(query.data?.cooldownIndexers ?? []).map((cooldown) => ({ kind: "cooldown" as const, cooldown })),
    ...(showAll ? queued : queued.slice(0, QUEUE_SHOWN)).map((job) => ({ kind: "queued" as const, job })),
  ]

  const priorityLabel = (priority: string) => t([`indexers.priorityLabels.${priority}`, "common:status.unknown"])

  const row = (item: ActivityItem): ResourceRow => {
    if (item.kind === "cooldown") {
      const { cooldown } = item
      const end = new Date(cooldown.cooldownEnd)
      const left = end.getTime() <= Date.now() ? t("indexers.activity.ready") : t("indexers.activity.left", { time: formatRelativeTime(end, false) })
      const waitText = indexerWaitText({ kind: cooldown.kind, until: cooldown.cooldownEnd }, t, formatISOTimestamp)
      return {
        title: cooldown.indexerName,
        icon: Pause,
        status: { tone: "warn", label: waitText ?? t("indexers.activity.rateLimited") },
        meta: cooldown.kind === "prowlarr_unavailable" ? [] : [left],
      }
    }
    const { job } = item
    const jobTitle = t("indexers.activity.jobTitle", { priority: priorityLabel(job.priority), time: formatTimeOnly(Date.parse(job.startedAt) / 1000, true) })
    const searched = job.releaseName || job.query
    return {
      title: searched ? incognito.torrentName({ hash: "", name: searched }) : jobTitle,
      icon: item.kind === "running" ? Zap : Clock,
      status: item.kind === "running"
        ? { tone: "ok", label: t("indexers.activity.running") }
        : { tone: "off", label: t("indexers.activity.queued") },
      meta: [
        ...(searched ? [jobTitle] : []),
        ...(job.progress ? [t("indexers.activity.indexersDone", { completed: formatCount(job.progress.completed), count: job.progress.total })] : []),
        ...(job.isRss && job.priority !== "rss" ? [t("indexers.priorityLabels.rss")] : []),
      ],
      expand: (
        <Facts
          items={[
            ...job.running.map((task) => ({ label: task.indexerName, value: t("indexers.activity.running") })),
            ...job.queued.map((task) => ({ label: task.indexerName, value: t("indexers.activity.queued") })),
          ]}
        />
      ),
    }
  }

  return (
    <Section
      title={t("indexers.activity.title")}
      description={t("indexers.activity.description")}
      footer={scheduler && t("indexers.activity.workersStatus", { count: scheduler.workerCount, used: formatCount(scheduler.workersInUse), total: formatCount(scheduler.workerCount) })}
      queries={[query]}
    >
      <div className="space-y-2">
        <ResourceList
          label={t("indexers.activity.title")}
          items={items}
          itemKey={(item) => item.kind === "cooldown" ? `cooldown-${item.cooldown.indexerId}-${item.cooldown.kind}` : `job-${item.job.jobId}`}
          row={row}
          empty={{ title: t("indexers.activity.noActiveTasks") }}
        />
        {queued.length > QUEUE_SHOWN && (
          <Button variant="ghost" size="sm" className="w-full max-sm:h-10" onClick={() => setShowAll(!showAll)}>
            {showAll ? t("indexers.searchHistory.showFewer") : t("indexers.searchHistory.showAll", { count: queued.length })}
            <ChevronDown className={cn("transition-transform", showAll && "rotate-180")} />
          </Button>
        )}
      </div>
    </Section>
  )
}
