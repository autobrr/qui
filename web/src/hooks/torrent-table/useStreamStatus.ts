/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useDebounce } from "@/hooks/useDebounce"
import { TORRENT_STREAM_POLL_INTERVAL_SECONDS } from "@/hooks/useTorrentListController"
import { formatRelativeTime } from "@/lib/dateTimeUtils"
import { resolveStreamFallbackStatus } from "@/lib/stream-status"
import { isClientConnectionErrorCode } from "@/lib/sync-stream-state"
import type { TorrentStreamMeta } from "@/types"
import { useMemo } from "react"
import { useTranslation } from "react-i18next"

const STREAM_STATUS_TRANSITION_DELAY_MS = 800

type StreamPhase = "pending" | "connecting" | "healthy" | "reconnecting" | "fallback"

export type StreamStatusTone = "success" | "warning" | "error" | "muted"

export interface StreamStatus {
  label: string
  message: string | null
  secondary: string | null
  dataAge: string | null
  tone: StreamStatusTone
  animate: boolean
  dotOnly?: boolean
}

export interface StreamStatusInput {
  isCrossSeedFiltering: boolean
  isStreaming: boolean
  streamConnected: boolean
  streamError?: string | null
  streamRetrying?: boolean
  streamNextRetryAt?: number | null
  streamRetryAttempt?: number
  streamMeta?: TorrentStreamMeta | null
  hasRows: boolean
}

export function isStreamStatusDegraded(status: StreamStatus): boolean {
  return status.tone === "warning" || status.tone === "error"
}

export function useStreamStatus({
  isCrossSeedFiltering,
  isStreaming,
  streamConnected,
  streamError,
  streamRetrying,
  streamNextRetryAt,
  streamRetryAttempt,
  streamMeta,
  hasRows,
}: StreamStatusInput): StreamStatus {
  const { t } = useTranslation("torrents")

  let derivedPhase: StreamPhase = "connecting"
  if (streamRetrying || typeof streamNextRetryAt === "number") {
    derivedPhase = "reconnecting"
  } else if (streamError) {
    derivedPhase = "fallback"
  } else if (isStreaming) {
    derivedPhase = "healthy"
  }

  const stablePhase = useDebounce<StreamPhase>(
    derivedPhase,
    derivedPhase === "healthy" || derivedPhase === "fallback" ? 0 : STREAM_STATUS_TRANSITION_DELAY_MS,
    derivedPhase === "connecting" ? "pending" : derivedPhase
  )

  return useMemo<StreamStatus>(() => {
    if (isCrossSeedFiltering) {
      return {
        label: t("statusBar.streamStatus.crossInstance.label"),
        message: t("statusBar.streamStatus.crossInstance.message"),
        secondary: t("statusBar.streamStatus.crossInstance.secondary", { seconds: 10 }),
        dataAge: null,
        tone: "muted",
        animate: false,
      }
    }

    const serverRetrySeconds =
      typeof streamMeta?.retryInSeconds === "number" && streamMeta.retryInSeconds > 0 ? streamMeta.retryInSeconds : null
    const safeRetryAttempt =
      typeof streamRetryAttempt === "number" && streamRetryAttempt > 0 ? streamRetryAttempt : 1
    const hasClientRetryScheduled = typeof streamNextRetryAt === "number"

    const backendStreamError = streamError && !isClientConnectionErrorCode(streamError) ? streamError : null

    switch (stablePhase) {
      case "reconnecting":
        return {
          label: t("statusBar.streamStatus.reconnecting.label"),
          message: backendStreamError ?? t("statusBar.streamStatus.reconnecting.message"),
          secondary: hasClientRetryScheduled ? t("statusBar.streamStatus.reconnecting.retryQueued", { attempt: safeRetryAttempt }) : t("statusBar.streamStatus.reconnecting.pollingContinues"),
          dataAge: null,
          tone: "warning",
          animate: true,
        }
      case "fallback": {
        const plan = resolveStreamFallbackStatus({
          hasData: hasRows,
          hasLastSuccessfulSync: Boolean(streamMeta?.lastSuccessfulSync),
        })
        const retrySecondary = serverRetrySeconds && serverRetrySeconds > 0 ? t("statusBar.streamStatus.fallback.serverRetry", { seconds: serverRetrySeconds }) : t("statusBar.streamStatus.fallback.retrying")

        if (plan.variant === "degraded") {
          const staleAge = plan.showStaleAge ? formatRelativeTime(streamMeta?.lastSuccessfulSync) : null
          let degradedSecondary = retrySecondary
          if (staleAge) {
            degradedSecondary = serverRetrySeconds && serverRetrySeconds > 0 ? t("statusBar.streamStatus.fallback.degraded.dataAgeRetry", { age: staleAge, seconds: serverRetrySeconds }) : t("statusBar.streamStatus.fallback.degraded.dataAge", { age: staleAge })
          }
          return {
            label: t("statusBar.streamStatus.fallback.degraded.label"),
            message: backendStreamError ?? t("statusBar.streamStatus.fallback.degraded.message"),
            secondary: degradedSecondary,
            dataAge: staleAge ? t("statusBar.streamStatus.fallback.degraded.dataAge", { age: staleAge }) : null,
            tone: plan.tone,
            animate: false,
          }
        }

        return {
          label: t("statusBar.streamStatus.fallback.label"),
          message: backendStreamError ?? t("statusBar.streamStatus.fallback.message"),
          secondary: retrySecondary,
          dataAge: null,
          tone: plan.tone,
          animate: false,
        }
      }
      case "pending":
        return {
          label: "",
          message: null,
          secondary: null,
          dataAge: null,
          tone: "muted",
          animate: false,
        }
      case "healthy":
        return {
          label: "",
          message: null,
          secondary: null,
          dataAge: null,
          tone: "success",
          animate: false,
        }
      default:
        return {
          label: t("statusBar.streamStatus.connecting.label"),
          message: t("statusBar.streamStatus.connecting.message", { seconds: TORRENT_STREAM_POLL_INTERVAL_SECONDS }),
          secondary: t("statusBar.streamStatus.connecting.secondary", { seconds: TORRENT_STREAM_POLL_INTERVAL_SECONDS }),
          dataAge: null,
          tone: "muted",
          animate: !streamConnected,
          dotOnly: true,
        }
    }
  }, [hasRows, isCrossSeedFiltering, stablePhase, streamConnected, streamError, streamMeta, streamNextRetryAt, streamRetryAttempt, t])
}
