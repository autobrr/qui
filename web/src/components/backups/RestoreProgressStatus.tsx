/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTranslation } from "react-i18next"

import { Progress } from "@/components/ui/progress"
import { formatCount } from "@/lib/utils"
import type { RestoreProgress } from "@/types"

export function RestoreProgressStatus({ progress }: { progress: RestoreProgress }) {
  const { t } = useTranslation("instances")
  const counting = progress.stage === "torrents" && progress.total > 0
  const label = {
    planning: t("backups.restore.progress.planning"),
    categories: t("backups.restore.progress.categories"),
    tags: t("backups.restore.progress.tags"),
    torrents: t("backups.restore.progress.torrents", { done: formatCount(progress.done), total: formatCount(progress.total) }),
  }[progress.stage]

  return (
    <div role="status" className="basis-full space-y-1">
      <Progress value={counting ? (progress.done / progress.total) * 100 : 0} indeterminate={!counting} className="h-2" />
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  )
}
