/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useIncognito } from "@/lib/incognito"
import { renderTextWithLinks } from "@/lib/linkUtils"
import { formatSpeedWithUnit, type SpeedUnit } from "@/lib/speedUnits"
import { formatBytes, formatDuration } from "@/lib/utils"
import type { Torrent, TorrentProperties } from "@/types"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { LoadFailed } from "./LoadFailed"
import { MobileInfoBlock, MobileInfoGroup, MobileInfoRow } from "./MobileDetails"

interface QueueLimits {
  enabled: boolean
  maxActiveDownloads: number
  maxActiveUploads: number
  maxActiveTorrents: number
}

interface MobileGeneralTabProps {
  torrent: Torrent
  properties: TorrentProperties
  pending: boolean
  commentPending: boolean
  createdByPending: boolean
  error: Error | null
  onRetry: () => void
  infohashV1?: string
  infohashV2?: string
  qbittorrentId: string
  speedUnit: SpeedUnit
  queueLimits: QueueLimits
  reannounceIn?: string
}

export function MobileGeneralTab({ torrent, properties, pending, commentPending, createdByPending, error, onRetry, infohashV1, infohashV2, qbittorrentId, speedUnit, queueLimits, reannounceIn }: MobileGeneralTabProps) {
  const { t } = useTranslation("torrents")
  const { formatTimestamp } = useDateTimeFormatters()
  const incognito = useIncognito()
  const displayName = incognito.torrentName(torrent)
  const displayInfohashV1 = incognito.hash(infohashV1 ?? "")
  const displayInfohashV2 = incognito.hash(infohashV2 ?? "")
  const displaySavePath = incognito.savePath(properties.save_path)
  const displayTempPath = incognito.savePath(properties.download_path)
  const displayCreatedBy = incognito.createdBy(properties.created_by)
  const displayComment = incognito.comment(properties.comment)
  const later = (value: ReactNode) => pending ? <Skeleton className="ml-auto h-4 w-16" /> : value
  const limitLabel = (limit: number) => limit > 0 && Number.isFinite(limit) ? formatSpeedWithUnit(limit, speedUnit) : "∞"
  const speedSub = (average: number, limit: number) => [
    ...(pending ? [] : [t("detailsPanel.labels.average", { value: formatSpeedWithUnit(average || 0, speedUnit) })]),
    t("detailsPanel.labels.limit", { value: limitLabel(limit) }),
  ].join(" · ")

  return (
    <div className="space-y-5 p-4" aria-busy={pending || undefined}>
      {error && pending && <LoadFailed onRetry={onRetry} />}
      <MobileInfoGroup title={t("detailsPanel.sections.generalInformation")}>
        <MobileInfoBlock label={t("detailsPanel.labels.torrentName")} copyValue={torrent.name}>
          {displayName || t("generalTab.na")}
        </MobileInfoBlock>
        <MobileInfoBlock label={t("detailsPanel.labels.infoHashV1")} mono copyValue={infohashV1}>
          {displayInfohashV1 || t("generalTab.na")}
        </MobileInfoBlock>
        {displayInfohashV2 && (
          <MobileInfoBlock label={t("detailsPanel.labels.infoHashV2")} mono copyValue={infohashV2}>
            {displayInfohashV2}
          </MobileInfoBlock>
        )}
        <MobileInfoBlock label={t("detailsPanel.labels.qbittorrentId")} mono copyValue={qbittorrentId}>
          {incognito.hash(qbittorrentId) || t("generalTab.na")}
        </MobileInfoBlock>
        <MobileInfoBlock label={t("detailsPanel.labels.savePath")} mono copyValue={properties.save_path}>
          {displaySavePath || t("generalTab.na")}
        </MobileInfoBlock>
        {properties.download_path && displayTempPath && (
          <MobileInfoBlock label={t("detailsPanel.labels.downloadPath")} mono copyValue={properties.download_path}>
            {displayTempPath}
          </MobileInfoBlock>
        )}
        {(createdByPending || displayCreatedBy) && (
          <MobileInfoBlock label={t("detailsPanel.labels.createdBy")}>
            {createdByPending ? <Skeleton className="inline-block h-4 w-32 align-middle" /> : renderTextWithLinks(displayCreatedBy)}
          </MobileInfoBlock>
        )}
        {(commentPending || displayComment) && (
          <MobileInfoBlock label={t("detailsPanel.labels.comment")}>
            {commentPending ? <Skeleton className="inline-block h-4 w-48 align-middle" /> : <span className="whitespace-pre-wrap break-words">{renderTextWithLinks(displayComment)}</span>}
          </MobileInfoBlock>
        )}
      </MobileInfoGroup>

      <MobileInfoGroup title={t("detailsPanel.sections.transferStatistics")}>
        <MobileInfoRow label={t("detailsPanel.labels.totalSize")}>{formatBytes(properties.total_size || torrent.size)}</MobileInfoRow>
        <MobileInfoRow label={t("generalTab.downloaded")}>{formatBytes(properties.total_downloaded || 0)}</MobileInfoRow>
        <MobileInfoRow label={t("generalTab.uploaded")}>{formatBytes(properties.total_uploaded || 0)}</MobileInfoRow>
        <MobileInfoRow label={t("detailsPanel.labels.shareRatio")}>{(properties.share_ratio || 0).toFixed(2)}</MobileInfoRow>
        <MobileInfoRow label={t("generalTab.pieces")} sub={pending ? undefined : t("detailsPanel.labels.pieceSizeEach", { size: formatBytes(properties.piece_size || 0) })}>
          {properties.pieces_have || 0} / {properties.pieces_num || 0}
        </MobileInfoRow>
        <MobileInfoRow label={t("generalTab.wasted")}>{later(formatBytes(properties.total_wasted || 0))}</MobileInfoRow>
      </MobileInfoGroup>

      <MobileInfoGroup title={t("generalTab.network")}>
        <MobileInfoRow label={t("detailsPanel.labels.downloadSpeed")} valueClassName="text-chart-text-2" sub={speedSub(properties.dl_speed_avg, properties.dl_limit)}>
          {formatSpeedWithUnit(properties.dl_speed || 0, speedUnit)}
        </MobileInfoRow>
        <MobileInfoRow label={t("detailsPanel.labels.uploadSpeed")} valueClassName="text-chart-text-3" sub={speedSub(properties.up_speed_avg, properties.up_limit)}>
          {formatSpeedWithUnit(properties.up_speed || 0, speedUnit)}
        </MobileInfoRow>
        <MobileInfoRow label={t("generalTab.seeds")}>{properties.seeds || 0} <span className="text-muted-foreground">/ {properties.seeds_total || 0}</span></MobileInfoRow>
        <MobileInfoRow label={t("generalTab.peers")}>{properties.peers || 0} <span className="text-muted-foreground">/ {properties.peers_total || 0}</span></MobileInfoRow>
      </MobileInfoGroup>

      {queueLimits.enabled && (
        <MobileInfoGroup title={t("detailsPanel.sections.queueManagement")}>
          <MobileInfoRow label={t("detailsPanel.labels.priority")}>
            {torrent.priority > 0 ? torrent.priority : t("detailsPanel.values.normal")}
            {(torrent.state === "queuedDL" || torrent.state === "queuedUP") && (
              <Badge variant="secondary" size="sm" className="ml-2 h-5">
                {t("detailsPanel.values.queued", { state: torrent.state === "queuedDL" ? "DL" : "UP" })}
              </Badge>
            )}
          </MobileInfoRow>
          {queueLimits.maxActiveDownloads > 0 && <MobileInfoRow label={t("detailsPanel.labels.maxDownloads")}>{queueLimits.maxActiveDownloads}</MobileInfoRow>}
          {queueLimits.maxActiveUploads > 0 && <MobileInfoRow label={t("detailsPanel.labels.maxUploads")}>{queueLimits.maxActiveUploads}</MobileInfoRow>}
          {queueLimits.maxActiveTorrents > 0 && <MobileInfoRow label={t("detailsPanel.labels.maxActive")}>{queueLimits.maxActiveTorrents}</MobileInfoRow>}
        </MobileInfoGroup>
      )}

      <MobileInfoGroup title={t("detailsPanel.sections.timeInformation")}>
        <MobileInfoRow label={t("generalTab.timeActive")}>{formatDuration(properties.time_elapsed || 0)}</MobileInfoRow>
        <MobileInfoRow label={t("generalTab.seedingTime")}>{formatDuration(properties.seeding_time || 0)}</MobileInfoRow>
        {reannounceIn !== undefined && <MobileInfoRow label={t("tableColumns.reannounce")}>{reannounceIn}</MobileInfoRow>}
        <MobileInfoRow label={t("detailsPanel.labels.added")}>{formatTimestamp(properties.addition_date, true)}</MobileInfoRow>
        {properties.completion_date > 0 && (
          <MobileInfoRow label={t("detailsPanel.labels.completed")}>{formatTimestamp(properties.completion_date, true)}</MobileInfoRow>
        )}
        {(pending || properties.creation_date > 0) && (
          <MobileInfoRow label={t("detailsPanel.labels.created")}>{later(formatTimestamp(properties.creation_date, true))}</MobileInfoRow>
        )}
      </MobileInfoGroup>
    </div>
  )
}
