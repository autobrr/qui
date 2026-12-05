/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncStreamManager } from "@/contexts/SyncStreamContext"
import { api } from "@/lib/api"
import { useEffect, useRef } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

export function DiscScanToasts(): null {
  const { t, i18n } = useTranslation()
  const { subscribeActivity } = useSyncStreamManager()
  const toasted = useRef(new Set<number>())

  useEffect(() => subscribeActivity(event => {
    if (event.kind !== "discscan.run" || !event.instanceId || !event.resourceId) return
    const runId = Number(event.resourceId)
    api.getDiscScan(event.instanceId, runId).then(async run => {
      if ((run.status !== "completed" && run.status !== "failed") || toasted.current.has(runId)) return
      toasted.current.add(runId)
      if (typeof i18n?.loadNamespaces === "function") {
        await i18n.loadNamespaces("torrents").catch(() => {})
      }
      if (run.status === "completed") toast.success(t("discScan.toast.completed", { ns: "torrents" }))
      else toast.error(t("discScan.toast.failed", { ns: "torrents", error: run.errorMessage ?? "" }))
    }).catch(() => {})
  }), [i18n, subscribeActivity, t])

  return null
}
