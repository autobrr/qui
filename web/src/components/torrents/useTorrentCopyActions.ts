/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { buildTorrentActionTargets } from "@/lib/torrent-action-targets"
import type { TorrentFieldName, TorrentFieldSelection } from "@/lib/torrent-field-request"
import { getTorrentDisplayHash, getTorrentFullPaths } from "@/lib/torrent-utils"
import { copyTextToClipboard } from "@/lib/utils"
import type { Torrent } from "@/types"
import { useCallback } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

type CopyKind = "name" | "hash" | "full path" | "magnet link"

const PLURAL_COPY_KINDS: Record<CopyKind, string> = {
  name: "names",
  hash: "hashes",
  "full path": "full paths",
  "magnet link": "magnet links",
}

export type FetchTorrentField = (field: TorrentFieldName, selection?: TorrentFieldSelection) => Promise<string[]>

export interface TorrentCopyActionsOptions {
  instanceId: number
  torrents: Torrent[]
  isAllSelected: boolean
  count: number
  onFetchTorrentField?: FetchTorrentField
}

export interface TorrentCopyActions {
  copyNames: () => void
  copyHashes: () => void
  copyFullPaths: () => void
  copyMagnetLinks: () => void
}

export function useTorrentCopyActions({ instanceId, torrents, isAllSelected, count, onFetchTorrentField }: TorrentCopyActionsOptions): TorrentCopyActions {
  const { t } = useTranslation("torrents")
  const coversUnloadedRows = isAllSelected && torrents.length < count
  const fetchesAll = coversUnloadedRows && Boolean(onFetchTorrentField)

  const copyToClipboard = useCallback(async (text: string, type: CopyKind, itemCount: number, toastId?: string | number) => {
    try {
      await copyTextToClipboard(text)
      const label = itemCount > 1 ? PLURAL_COPY_KINDS[type] : type
      toast.success(t("contextMenu.toast.torrentCopied", { label }), { id: toastId })
    } catch {
      toast.error(t("contextMenu.toast.failedToCopy"), { id: toastId })
    }
  }, [t])

  const copyFetched = useCallback(async (field: TorrentFieldName, type: CopyKind, missing: string, failed: string, selection?: TorrentFieldSelection) => {
    if (!onFetchTorrentField) {
      toast.error(missing)
      return
    }
    const toastId = toast.loading(t("contextMenu.toast.fetchingForCopy"))
    try {
      const values = await onFetchTorrentField(field, selection)
      if (values.length === 0) {
        toast.error(missing, { id: toastId })
        return
      }
      void copyToClipboard(values.join("\n"), type, values.length, toastId)
    } catch (error) {
      console.error(`Failed to fetch torrent ${field}:`, error)
      toast.error(failed, { id: toastId })
    }
  }, [copyToClipboard, onFetchTorrentField, t])

  const copyLoaded = useCallback((values: string[], type: CopyKind, missing: string) => {
    if (values.length === 0) {
      toast.error(missing)
      return
    }
    void copyToClipboard(values.join("\n"), type, values.length)
  }, [copyToClipboard])

  const copyNames = useCallback(() => {
    if (fetchesAll) return void copyFetched("name", "name", t("contextMenu.toast.nameNotAvailable"), t("contextMenu.toast.failedToFetchNames"))
    copyLoaded(torrents.map(torrent => (torrent.name ?? "").trim()).filter(Boolean), "name", t("contextMenu.toast.nameNotAvailable"))
  }, [fetchesAll, copyFetched, copyLoaded, torrents, t])

  const copyHashes = useCallback(() => {
    if (fetchesAll) return void copyFetched("hash", "hash", t("contextMenu.toast.hashNotAvailable"), t("contextMenu.toast.failedToFetchHashes"))
    copyLoaded(torrents.map(torrent => (getTorrentDisplayHash(torrent) || torrent.hash || "").trim()).filter(Boolean), "hash", t("contextMenu.toast.hashNotAvailable"))
  }, [fetchesAll, copyFetched, copyLoaded, torrents, t])

  const copyFullPaths = useCallback(() => {
    if (fetchesAll) return void copyFetched("full_path", "full path", t("contextMenu.toast.fullPathNotAvailable"), t("contextMenu.toast.failedToFetchPaths"))
    copyLoaded(getTorrentFullPaths(torrents), "full path", t("contextMenu.toast.fullPathNotAvailable"))
  }, [fetchesAll, copyFetched, copyLoaded, torrents, t])

  const copyMagnetLinks = useCallback(() => {
    const selection = coversUnloadedRows ? undefined : { hashes: torrents.map(torrent => torrent.hash), targets: buildTorrentActionTargets(torrents, instanceId) }
    void copyFetched("magnet_uri", "magnet link", t("contextMenu.toast.magnetNotAvailable"), t("contextMenu.toast.failedToFetchMagnets"), selection)
  }, [copyFetched, coversUnloadedRows, torrents, instanceId, t])

  return { copyNames, copyHashes, copyFullPaths, copyMagnetLinks }
}
