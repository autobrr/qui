/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ListFacts } from "@/contexts/TorrentSelectionContext"
import { api } from "@/lib/api"
import { buildTorrentActionTargets } from "@/lib/torrent-action-targets"
import { buildTorrentFieldRequest, type TorrentFieldName } from "@/lib/torrent-field-request"
import type { ActionTarget } from "@/lib/torrent-selection"
import { getTorrentDisplayHash, getTorrentFullPaths } from "@/lib/torrent-utils"
import { copyTextToClipboard } from "@/lib/utils"
import type { Torrent } from "@/types"
import { useCallback } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

const COPY_LABELS = {
  name: ["name", "names"],
  hash: ["hash", "hashes"],
  full_path: ["full path", "full paths"],
  magnet_uri: ["magnet link", "magnet links"],
}

function loadedValues(field: Exclude<TorrentFieldName, "magnet_uri">, torrents: Torrent[]) {
  switch (field) {
    case "name": return torrents.map(torrent => (torrent.name ?? "").trim()).filter(Boolean)
    case "hash": return torrents.map(torrent => (getTorrentDisplayHash(torrent) || torrent.hash || "").trim()).filter(Boolean)
    case "full_path": return getTorrentFullPaths(torrents)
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
      hash: t("contextMenu.toast.hashNotAvailable"),
      full_path: t("contextMenu.toast.fullPathNotAvailable"),
      magnet_uri: t("contextMenu.toast.magnetNotAvailable"),
    }
    let id: string | number | undefined
    let values: string[] | undefined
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
          if (!values.length) throw new Error("Empty torrent field")
          return values.join("\n")
        })
        await writeFetchedText(text)
      } else {
        values = loadedValues(field, torrents)
        if (!values.length) {
          toast.error(missing[field], { id })
          return
        }
        await copyTextToClipboard(values.join("\n"))
      }
      const label = COPY_LABELS[field][values && values.length > 1 ? 1 : 0]
      toast.success(t("contextMenu.toast.torrentCopied", { label }), { id })
    } catch (error) {
      if (values) {
        toast.error(values.length ? t("contextMenu.toast.failedToCopy") : missing[field], { id })
        return
      }
      console.error(`Failed to fetch torrent ${field}:`, error)
      const failed = {
        name: t("contextMenu.toast.failedToFetchNames"),
        hash: t("contextMenu.toast.failedToFetchHashes"),
        full_path: t("contextMenu.toast.failedToFetchPaths"),
        magnet_uri: t("contextMenu.toast.failedToFetchMagnets"),
      }
      toast.error(failed[field], { id })
    }
  }, [instanceId, target, facts, t])
}
