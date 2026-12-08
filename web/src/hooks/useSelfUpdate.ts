/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMutation, useQuery } from "@tanstack/react-query"
import { useBlocker } from "@tanstack/react-router"
import { useEffect, useState } from "react"

import { api, clearQuiServiceWorker, setSSORecoveryPaused } from "@/lib/api"
import { useBootDeferred } from "@/lib/boot-defer"
import { getAppVersion } from "@/lib/build-info"
import { withBasePath } from "@/lib/base-url"
import type { SelfUpdateResult } from "@/types"

export type RestartOverlay = "hidden" | "restarting" | "waiting" | "slow" | "reloading" | "notApplied" | "installed"

const POLL_INTERVAL_MS = 1000
const PROGRESS_INTERVAL_MS = 500
const SLOW_AFTER_MS = 60_000

const withoutV = (version: string) => version.trim().replace(/^v/, "")

interface ActionTarget {
  startedAt: string
  update?: SelfUpdateResult
}

export type SelfUpdate = ReturnType<typeof useSelfUpdate>

type SystemAction = { kind: "restart" } | { kind: "update"; tag: string } | { kind: "shrink" }

export function useVersionInfo() {
  const ready = useBootDeferred()
  return useQuery({
    queryKey: ["version"],
    queryFn: () => api.getVersion(),
    staleTime: 5 * 60 * 1000,
    enabled: ready,
  })
}

export function useSelfUpdate() {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [overlay, setOverlay] = useState<RestartOverlay>("hidden")

  const versionQuery = useVersionInfo()
  const versionKnown = versionQuery.data !== undefined

  const actionMutation = useMutation({
    mutationFn: async (action: SystemAction): Promise<ActionTarget | null> => {
      const { startedAt } = await api.getApplicationInfo()
      setSSORecoveryPaused(true)
      switch (action.kind) {
        case "restart":
          await api.restartQui()
          return { startedAt }
        case "shrink": {
          const { restarting } = await api.requestDatabaseShrink()
          if (!restarting) {
            setSSORecoveryPaused(false)
            return null
          }
          return { startedAt }
        }
        case "update":
          return { startedAt, update: await api.selfUpdateQui(action.tag) }
      }
    },
    onError: () => setSSORecoveryPaused(false),
    onSuccess: (target) => {
      setConfirmOpen(false)
      if (target) {
        setOverlay("restarting")
      }
    },
  })

  const installing = actionMutation.isPending && actionMutation.variables.kind === "update"
  const progressQuery = useQuery({
    queryKey: ["self-update-progress", actionMutation.submittedAt],
    queryFn: () => api.getSelfUpdateProgress(),
    enabled: installing,
    refetchInterval: PROGRESS_INTERVAL_MS,
    retry: false,
    gcTime: 0,
  })

  const overlayActive = overlay !== "hidden"
  useBlocker({
    shouldBlockFn: () => true,
    disabled: !overlayActive && !actionMutation.isPending,
    enableBeforeUnload: false,
  })
  const target = actionMutation.data ?? undefined
  useEffect(() => {
    if (!overlayActive || !target) {
      return
    }
    const controller = new AbortController()
    const stopped = () => setOverlay((current) => current === "restarting" ? "waiting" : current)
    let pollTimer = 0
    const poll = async () => {
      try {
        const response = await fetch(withBasePath("/api/application/info"), {
          cache: "no-store",
          credentials: "include",
          signal: controller.signal,
        })
        if (response.ok) {
          const info = await response.json().catch(() => null) as { startedAt?: string; version?: string } | null
          if (info?.startedAt && info.startedAt !== target.startedAt) {
            if (!target.update) {
              setOverlay("reloading")
              window.location.reload()
              return
            }
            if (withoutV(info.version ?? "") !== withoutV(target.update.version)) {
              setOverlay("notApplied")
              return
            }
            if (!target.update.backupError) {
              setOverlay("reloading")
            }
            await clearQuiServiceWorker()
            if (target.update.backupError) {
              setOverlay("installed")
              return
            }
            window.location.reload()
            return
          }
        }
        if (!response.ok) {
          stopped()
        }
      } catch {
        if (controller.signal.aborted) return
        stopped()
      }
      if (!controller.signal.aborted) {
        pollTimer = window.setTimeout(poll, POLL_INTERVAL_MS)
      }
    }
    pollTimer = window.setTimeout(poll, POLL_INTERVAL_MS)
    const slowTimer = window.setTimeout(() => setOverlay((current) => current === "restarting" || current === "waiting" ? "slow" : current), SLOW_AFTER_MS)

    return () => {
      controller.abort()
      window.clearTimeout(pollTimer)
      window.clearTimeout(slowTimer)
      setSSORecoveryPaused(false)
    }
  }, [overlayActive, target])

  return {
    restartAvailable: versionQuery.data?.restart === true,
    selfUpdateAvailable: versionQuery.data?.selfUpdate === true,
    currentVersion: withoutV(versionQuery.data?.version ?? getAppVersion()),
    selfUpdateUnavailableReason: versionQuery.data?.selfUpdateUnavailableReason,
    supportChecking: !versionKnown && (versionQuery.isPending || versionQuery.isFetching),
    supportCheckFailed: !versionKnown && versionQuery.isError && !versionQuery.isFetching,
    retrySupportCheck: () => void versionQuery.refetch(),
    confirmOpen,
    setConfirmOpen: (open: boolean) => {
      if (overlayActive || (!open && actionMutation.isPending)) {
        return
      }
      setConfirmOpen(open)
      if (!open && actionMutation.isError) {
        actionMutation.reset()
      }
    },
    restart: () => actionMutation.mutateAsync({ kind: "restart" }),
    install: (tag: string) => actionMutation.mutate({ kind: "update", tag }),
    shrink: async () => (await actionMutation.mutateAsync({ kind: "shrink" })) !== null,
    pending: actionMutation.isPending,
    progress: installing && !progressQuery.isError ? progressQuery.data : undefined,
    error: actionMutation.error,
    overlay,
    update: target?.update,
  }
}
