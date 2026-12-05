/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useCallback, useState } from "react"
import { api } from "@/lib/api"
import { isAllInstancesScope } from "@/lib/instances"
import { getTorrentTargetInstanceId } from "@/lib/torrent-action-targets"
import type { ActionTarget } from "@/lib/torrent-selection"
import { formatCount } from "@/lib/utils"
import type { Torrent, TorrentFilters } from "@/types"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

interface UseTorrentExporterOptions {
  instanceId: number
}

const TORRENT_ARCHIVE_THRESHOLD = 10

export function useTorrentExporter({ instanceId }: UseTorrentExporterOptions) {
  const { t } = useTranslation("torrents")
  const [isExporting, setIsExporting] = useState(false)

  const exportTorrents = useCallback(async (target: ActionTarget, sortField?: string, sortOrder?: "asc" | "desc") => {
    const isAllSelected = target.kind === "selectAll"
    const { filters, search, excludeHashes, excludeTargets, instanceIds } = isAllSelected ? target.selectAll : {}
    const hashes = isAllSelected ? [] : target.targets?.map(t => t.hash) ?? target.hashes
    const torrents = target.previewTorrents

    const sanitizedHashes = Array.from(new Set(hashes)).filter(Boolean)
    const excludeSet = new Set(excludeHashes ?? [])
    const excludeTargetSet = new Set((excludeTargets ?? []).map(target => targetKey(target.instanceId, target.hash)))

    if (!isAllSelected && sanitizedHashes.length === 0) {
      return
    }

    setIsExporting(true)
    let archiveToastId: string | number | undefined

    try {
      let targets: Torrent[]
      if (isAllSelected) {
        const matching = await fetchAllMatchingTorrents({
          instanceId,
          instanceIds,
          filters,
          search,
          sortField,
          sortOrder,
          excludeSet,
          excludeTargetSet,
        })
        if (matching === null) {
          toast.error(t("contextMenu.toast.exportFailed"))
          return
        }
        targets = matching
      } else {
        targets = dedupeTorrents(torrents, sanitizedHashes, instanceId)
      }

      if (targets.length === 0) {
        toast.info(t("contextMenu.toast.noTorrentsFoundToExport"))
        return
      }

      if (targets.length > TORRENT_ARCHIVE_THRESHOLD) {
        const toastId = toast.loading(t("contextMenu.exportTorrents", { count: targets.length }))
        archiveToastId = toastId
        const { blob, filename } = await api.exportTorrentsArchive(targets.map(torrent => ({
          instanceId: getTorrentTargetInstanceId(torrent, instanceId),
          instanceName: (torrent as Torrent & { instanceName?: string }).instanceName ?? "",
          hash: torrent.hash,
          category: torrent.category,
        })), done => {
          toast.loading(t("contextMenu.toast.exportingProgress", { count: targets.length, done: formatCount(Math.min(done, targets.length)), total: formatCount(targets.length) }), { id: toastId })
        })
        triggerBrowserDownload(blob, filename || "qui-torrents.zip")
        toast.success(t("creationTasks.toast.downloadStarted"), { id: archiveToastId })
        return
      }

      const filenameCounts = new Map<string, number>()
      let exportedCount = 0
      if (targets.length > 1) {
        archiveToastId = toast.loading(t("contextMenu.toast.exportingProgress", { count: targets.length, done: formatCount(0), total: formatCount(targets.length) }))
      }

      for (const torrent of targets) {
        const targetInstanceId = getTorrentTargetInstanceId(torrent, instanceId)
        const { blob, filename } = await api.exportTorrent(targetInstanceId, torrent.hash)
        const fallbackName = filename || torrent.name || torrent.hash
        const downloadName = buildDownloadName(torrent.hash, fallbackName)
        const uniqueName = ensureUniqueFilename(downloadName, filenameCounts)

        triggerBrowserDownload(blob, uniqueName)
        exportedCount += 1
        if (archiveToastId !== undefined) {
          toast.loading(t("contextMenu.toast.exportingProgress", { count: targets.length, done: formatCount(exportedCount), total: formatCount(targets.length) }), { id: archiveToastId })
        }
      }

      const progressToast = archiveToastId === undefined ? [] : [{ id: archiveToastId }] as const
      if (exportedCount === 0) {
        toast.info(t("contextMenu.toast.noTorrentsExported"), ...progressToast)
      } else {
        toast.success(exportedCount === 1 ? t("contextMenu.toast.torrentExported") : t("contextMenu.toast.torrentsExported", { count: exportedCount, total: formatCount(exportedCount) }), ...progressToast)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : t("contextMenu.toast.exportFailed")
      if (archiveToastId === undefined) {
        toast.error(message)
      } else {
        toast.error(message, { id: archiveToastId })
      }
    } finally {
      setIsExporting(false)
    }
  }, [instanceId, t])

  return { exportTorrents, isExporting }
}

async function fetchAllMatchingTorrents({
  instanceId,
  instanceIds,
  filters,
  search,
  sortField,
  sortOrder,
  excludeSet,
  excludeTargetSet,
}: {
  instanceId: number
  instanceIds?: number[]
  filters?: TorrentFilters
  search?: string
  sortField?: string
  sortOrder?: "asc" | "desc"
  excludeSet: Set<string>
  excludeTargetSet: Set<string>
}): Promise<Torrent[] | null> {
  const results: Torrent[] = []
  const seen = new Set<string>()
  let page = 0
  const limit = 300
  const allInstances = isAllInstancesScope(instanceId)

  while (true) {
    const params = {
      page,
      limit,
      filters,
      search,
      sort: sortField,
      order: sortOrder,
    }
    const response = allInstances? await api.getCrossInstanceTorrents({ ...params, instanceIds }): await api.getTorrents(instanceId, params)
    if (response.partialResults) {
      return null
    }

    const pageTorrents = allInstances? response.crossInstanceTorrents ?? response.cross_instance_torrents ?? []: response.torrents ?? []

    for (const torrent of pageTorrents) {
      const key = targetKey(getTorrentTargetInstanceId(torrent, instanceId), torrent.hash)
      if (seen.has(key) || excludeSet.has(torrent.hash) || excludeTargetSet.has(key)) {
        continue
      }
      seen.add(key)
      results.push(torrent)
    }

    const hasMoreFlag = response.hasMore
    const hasMore = hasMoreFlag === undefined ? pageTorrents.length === limit : hasMoreFlag

    if (!hasMore || pageTorrents.length === 0) {
      break
    }

    page += 1

    if (page > 10000) {
      break
    }
  }

  return results
}

function targetKey(instanceId: number, hash: string): string {
  return `${instanceId}:${hash.toLowerCase()}`
}

function dedupeTorrents(torrents: Torrent[], hashes: string[], fallbackInstanceId: number): Torrent[] {
  const wanted = new Set(hashes.map(hash => hash.toLowerCase()))
  const seen = new Set<string>()

  const results: Torrent[] = []
  for (const torrent of torrents) {
    const hash = torrent.hash?.trim()
    if (!hash || !wanted.has(hash.toLowerCase())) {
      continue
    }

    const key = targetKey(getTorrentTargetInstanceId(torrent, fallbackInstanceId), hash)
    if (seen.has(key)) {
      continue
    }

    seen.add(key)
    results.push(torrent)
  }
  return results
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = objectUrl
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(objectUrl)
}

function buildDownloadName(hash: string, fallback: string): string {
  const baseName = fallback.trim() || hash
  if (baseName.toLowerCase().endsWith(".torrent")) {
    return baseName
  }
  return `${baseName}.torrent`
}

function ensureUniqueFilename(filename: string, counts: Map<string, number>): string {
  const dotIndex = filename.lastIndexOf(".")
  const base = dotIndex > 0 ? filename.slice(0, dotIndex) : filename
  const extension = dotIndex > 0 ? filename.slice(dotIndex) : ""

  const currentCount = counts.get(base) ?? 0
  if (currentCount === 0) {
    counts.set(base, 1)
    return filename
  }

  const nextCount = currentCount + 1
  counts.set(base, nextCount)
  return `${base} (${nextCount})${extension}`
}
