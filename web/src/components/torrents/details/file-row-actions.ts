/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { FileTreeNode } from "@/lib/file-tree"
import { copyTextToClipboard, joinPath } from "@/lib/utils"
import type { TorrentFile } from "@/types"
import type { TFunction } from "i18next"
import { Copy, Download, Info, Pencil } from "lucide-react"
import { toast } from "sonner"
import type { RowAction } from "./RowActions"

// i18n-namespace: torrents

export interface FileRowHandlers {
  savePath?: string
  incognito: boolean
  onRenameFile?: (filePath: string) => void
  onRenameFolder?: (folderPath: string) => void
  onDownloadFile?: (file: TorrentFile) => void
  onShowMediaInfo?: (file: TorrentFile) => void
}

export function hasFileRowActions(handlers: FileRowHandlers): boolean {
  return Boolean(handlers.onRenameFile || handlers.onRenameFolder || handlers.onDownloadFile || handlers.onShowMediaInfo)
}

export function fileRowActions(node: FileTreeNode, handlers: FileRowHandlers, t: TFunction<"torrents">): RowAction[] {
  const { savePath, incognito, onRenameFile, onRenameFolder, onDownloadFile, onShowMediaInfo } = handlers
  const file = node.kind === "file" ? node.file : undefined
  const copyPath = async () => {
    try {
      await copyTextToClipboard(savePath ? joinPath(savePath, node.id) : node.id)
      toast.success(file ? t("fileTable.filePathCopied") : t("fileTable.folderPathCopied"))
    } catch {
      toast.error(t("fileTable.copyPathFailed"))
    }
  }
  const actions: RowAction[] = [{ id: "copy", label: t("fileTable.copyPath"), icon: Copy, onSelect: () => void copyPath() }]
  if (file && onDownloadFile) {
    actions.push({ id: "download", label: t("fileTable.download"), icon: Download, disabled: incognito, onSelect: () => onDownloadFile(file) })
  }
  if (file && onShowMediaInfo) {
    actions.push({ id: "mediainfo", label: t("fileTable.mediaInfo"), icon: Info, disabled: incognito, onSelect: () => onShowMediaInfo(file) })
  }
  if (file && onRenameFile) {
    actions.push({ id: "rename", label: t("fileTable.renameFile"), icon: Pencil, onSelect: () => onRenameFile(node.id) })
  }
  if (!file && onRenameFolder) {
    actions.push({ id: "rename", label: t("fileTable.renameFolder"), icon: Pencil, onSelect: () => onRenameFolder(node.id) })
  }
  return actions
}
