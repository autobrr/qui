/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ListFacts } from "@/contexts/TorrentSelectionContext"
import { api } from "@/lib/api"
import { buildTorrentActionTargets } from "@/lib/torrent-action-targets"
import { buildTorrentFieldRequest, type TorrentFieldName } from "@/lib/torrent-field-request"
import type { ActionTarget } from "@/lib/torrent-selection"
import { getTorrentFullPaths, resolveTorrentIdentifiers, type TorrentIdentifier } from "@/lib/torrent-utils"
import { copyTextToClipboard } from "@/lib/utils"
import type { Torrent } from "@/types"
import type { TFunction } from "i18next"
import { useCallback } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

const COPY_LABELS = {
  name: ["name", "names"],
  full_path: ["full path", "full paths"],
  magnet_uri: ["magnet link", "magnet links"],
}

function loadedValues(field: Exclude<TorrentFieldName, "magnet_uri">, torrents: Torrent[]) {
  switch (field) {
    case "name": return torrents.map(torrent => (torrent.name ?? "").trim()).filter(Boolean)
    case "full_path": return getTorrentFullPaths(torrents)
    default: return torrents.map(torrent => resolveTorrentIdentifiers(torrent)[field]).filter(Boolean)
  }
}

function copiedIdentifiers(field: TorrentIdentifier, count: number, t: TFunction<"torrents">) {
  switch (field) {
    case "infohash_v1": return t("contextMenu.toast.infohashV1Copied", { count })
    case "infohash_v2": return t("contextMenu.toast.infohashV2Copied", { count })
    case "qbittorrent_id": return t("contextMenu.toast.qbittorrentIdCopied", { count })
  }
}

function missingIdentifiers(field: TorrentIdentifier, count: number, t: TFunction<"torrents">) {
  switch (field) {
    case "infohash_v1": return t("contextMenu.toast.infohashV1Missing", { count })
    case "infohash_v2": return t("contextMenu.toast.infohashV2Missing", { count })
    case "qbittorrent_id": return t("contextMenu.toast.qbittorrentIdMissing", { count })
  }
}

function copiedMessage(field: TorrentFieldName, count: number, skipped: number, t: TFunction<"torrents">): string {
  switch (field) {
    case "name":
    case "full_path":
    case "magnet_uri":
      return t("contextMenu.toast.torrentCopied", { label: COPY_LABELS[field][count > 1 ? 1 : 0] })
    default: {
      const copied = copiedIdentifiers(field, count, t)
      return skipped > 0
        ? t("contextMenu.toast.copiedWithMissing", { copied, missing: missingIdentifiers(field, skipped, t) })
        : copied
    }
  }
}

async function writeFetchedText(text: Promise<string>): Promise<void> {
  if (window.isSecureContext && navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
    const blob = text.then(value => new Blob([value], { type: "text/plain" }))
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })])
      return
    } catch {
      await blob
    }
  }
  await copyTextToClipboard(await text)
}

export function useTorrentCopyActions(instanceId: number, target: ActionTarget, facts: Pick<ListFacts, "sortField" | "sortOrder" | "isCrossInstance">) {
  const { t } = useTranslation("torrents")

  return useCallback(async (field: TorrentFieldName, readOnlyRow?: Torrent) => {
    const torrents = readOnlyRow ? [readOnlyRow] : target.previewTorrents
    const unloaded = !readOnlyRow && torrents.length < target.count
    const missing = {
      name: t("contextMenu.toast.nameNotAvailable"),
      infohash_v1: t("contextMenu.toast.infohashV1NotAvailable"),
      infohash_v2: t("contextMenu.toast.infohashV2NotAvailable"),
      qbittorrent_id: t("contextMenu.toast.qbittorrentIdNotAvailable"),
      full_path: t("contextMenu.toast.fullPathNotAvailable"),
      magnet_uri: t("contextMenu.toast.magnetNotAvailable"),
    }
    let id: string | number | undefined
    let values: string[] | undefined
    let skipped = 0
    try {
      if (unloaded || field === "magnet_uri") {
        id = toast.loading(t("contextMenu.toast.fetchingForCopy"))
        const selection = unloaded
          ? target.kind === "selectAll" ? undefined : { hashes: target.hashes, targets: target.targets ?? [] }
          : { hashes: torrents.map(torrent => torrent.hash), targets: buildTorrentActionTargets(torrents, instanceId) }
        const request = buildTorrentFieldRequest({
          isCrossInstance: facts.isCrossInstance,
          sort: facts.sortField,
          order: facts.sortOrder,
          ...(target.kind === "selectAll" ? target.selectAll : undefined),
        }, selection)
        const text = api.getTorrentField(instanceId, field, request).then(response => {
          values = response.values
          skipped = response.skipped ?? 0
          if (!values.length) throw new Error("Empty torrent field")
          return values.join("\n")
        })
        await writeFetchedText(text)
      } else {
        values = loadedValues(field, torrents)
        skipped = torrents.length - values.length
        if (!values.length) {
          toast.error(missing[field], { id })
          return
        }
        await copyTextToClipboard(values.join("\n"))
      }
      toast.success(copiedMessage(field, values?.length ?? 0, skipped, t), { id })
    } catch (error) {
      if (values) {
        toast.error(values.length ? t("contextMenu.toast.failedToCopy") : missing[field], { id })
        return
      }
      console.error(`Failed to fetch torrent ${field}:`, error)
      const failed = {
        name: t("contextMenu.toast.failedToFetchNames"),
        infohash_v1: t("contextMenu.toast.failedToFetchHashes"),
        infohash_v2: t("contextMenu.toast.failedToFetchHashes"),
        qbittorrent_id: t("contextMenu.toast.failedToFetchHashes"),
        full_path: t("contextMenu.toast.failedToFetchPaths"),
        magnet_uri: t("contextMenu.toast.failedToFetchMagnets"),
      }
      toast.error(failed[field], { id })
    }
  }, [instanceId, target, facts, t])
}
