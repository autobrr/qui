/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { TablePlaceholder } from "@/components/kit/Placeholder"
import { Button } from "@/components/ui/button"
import { PathCell } from "@/components/ui/path-cell"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { ORPHAN_SCAN_PREVIEW_PAGE_SIZE, useConfirmOrphanScanDeletion, useOrphanScanRun } from "@/hooks/useOrphanScan"
import { api } from "@/lib/api"
import { type CsvColumn, downloadBlob, toCsv } from "@/lib/csv-export"
import { useIncognito } from "@/lib/incognito"
import { formatBytes, formatCount } from "@/lib/utils"
import type { OrphanScanFile, OrphanScanRun } from "@/types"
import { Download, Folder, Trash2 } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

interface OrphanScanPreviewDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  instanceId: number
  run: OrphanScanRun
}

type ExportState = { phase: "idle" } | { phase: "exporting"; done: number }

interface LoadedFiles {
  page?: OrphanScanFile[]
  files: OrphanScanFile[]
}

function appendNewFiles(files: OrphanScanFile[], page: OrphanScanFile[]): OrphanScanFile[] {
  const seen = new Set(files.map((f) => f.id))
  return [...files, ...page.filter((f) => !seen.has(f.id))]
}

export function OrphanScanPreviewDialog({
  open,
  onOpenChange,
  instanceId,
  run: seedRun,
}: OrphanScanPreviewDialogProps) {
  const runId = seedRun.id
  const { t } = useTranslation("instances")
  const { formatISOTimestamp } = useDateTimeFormatters()
  const incognito = useIncognito()
  const [offset, setOffset] = useState(0)
  const [loaded, setLoaded] = useState<LoadedFiles>({ files: [] })
  const [exportState, setExportState] = useState<ExportState>({ phase: "idle" })

  const runQuery = useOrphanScanRun(instanceId, runId, { limit: ORPHAN_SCAN_PREVIEW_PAGE_SIZE, offset }, { enabled: open })

  const confirmMutation = useConfirmOrphanScanDeletion(instanceId)

  const page = runQuery.data?.files
  if (page && page !== loaded.page) {
    setLoaded({ page, files: appendNewFiles(loaded.files, page) })
  }
  const files = loaded.files

  const loadedRun = runQuery.data
  const run = loadedRun ?? seedRun
  const totalItems = run.filesFound
  const deleteUnavailable = !run.identityComplete
  const hasMore = files.length < totalItems
  const totalSize = run.bytesReclaimed || 0

  const handleLoadMore = () => {
    if (runQuery.isError) {
      void runQuery.refetch()
      return
    }
    setOffset((prev) => prev + ORPHAN_SCAN_PREVIEW_PAGE_SIZE)
  }

  const handleConfirm = () => {
    confirmMutation.mutate(runId, {
      onSuccess: () => {
        toast.success(t("preferences.orphanScanPreview.toast.deletionStarted"), { description: t("preferences.orphanScanPreview.toast.deletionDescription") })
        onOpenChange(false)
      },
      onError: (error) => {
        toast.error(t("preferences.orphanScanPreview.toast.deletionFailed"), {
          description: error instanceof Error ? error.message : undefined,
        })
      },
    })
  }

  const csvColumns: CsvColumn<OrphanScanFile>[] = [
    { header: "Path", accessor: f => f.filePath },
    { header: "Type", accessor: f => f.isAbandonedDir ? "directory" : "file" },
    { header: "Size", accessor: f => f.isAbandonedDir ? "" : formatBytes(f.fileSize) },
    { header: "Size (bytes)", accessor: f => f.isAbandonedDir ? "" : f.fileSize },
    { header: "Modified", accessor: f => f.modifiedAt ?? "" },
  ]

  const handleExport = async () => {
    if (totalItems === 0) return

    setExportState({ phase: "exporting", done: 0 })
    try {
      const pageSize = 500
      const allItems: OrphanScanFile[] = []
      let exportOffset = 0

      while (allItems.length < totalItems) {
        const result = await api.getOrphanScanRun(instanceId, runId, {
          limit: pageSize,
          offset: exportOffset,
        })
        allItems.push(...result.files)
        setExportState({ phase: "exporting", done: allItems.length })
        exportOffset += pageSize
        if (result.files.length === 0) break
      }

      const csv = toCsv(allItems, csvColumns)
      downloadBlob(csv, `orphan_scan_${runId}.csv`)
      toast.success(t("preferences.orphanScanPreview.toast.exportedItems", { count: allItems.length }))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("preferences.orphanScanPreview.toast.exportFailed"))
    } finally {
      setExportState({ phase: "idle" })
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[85dvh] flex flex-col">
        <DialogHeader>
          <DialogTitle>{t("preferences.orphanScanPreview.title")}</DialogTitle>
          <DialogDescription>
            {deleteUnavailable ? t("preferences.orphanScanPreview.remoteDescription") : t("preferences.orphanScanPreview.description")}
          </DialogDescription>
        </DialogHeader>

        <div className="text-sm text-muted-foreground">
          {t("preferences.orphanScanPreview.itemsCount", { count: run.filesFound, items: formatCount(run.filesFound), size: formatBytes(totalSize) })}
          {run.truncated && t("preferences.orphanScanPreview.truncated")}
        </div>

        {run.errorMessage && (
          <div role="alert" className="shrink-0 max-h-40 overflow-auto rounded-md border border-warning/20 bg-warning/10 p-3 text-sm text-warning">
            {run.partial && <p className="mb-1 font-medium">{t("preferences.orphanScanOverview.statusPartial")}</p>}
            <p className="whitespace-pre-wrap break-all">{incognito.reason(run.errorMessage)}</p>
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-hidden border rounded-lg">
          <Table stickyHeader containerClassName="max-h-[50vh]" className="min-w-[640px]">
            <TableHeader className="bg-muted">
              <TableRow className="hover:bg-transparent">
                <TableHead>{t("preferences.orphanScanPreview.path")}</TableHead>
                <TableHead className="text-right">{t("preferences.orphanScanPreview.size")}</TableHead>
                <TableHead className="text-right">{t("preferences.orphanScanPreview.modified")}</TableHead>
                <TableHead>{t("preferences.orphanScanPreview.status")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {files.map((f) => (
                <TableRow key={f.id} className="hover:bg-muted/30">
                  <TableCell className="w-full max-w-0">
                    <div className="flex items-center gap-1.5">
                      {f.isAbandonedDir && (
                        <Folder
                          className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                          aria-label={t("preferences.orphanScanPreview.directory")}
                        />
                      )}
                      <PathCell path={f.filePath} shownPath={incognito.filePath(f.filePath)} />
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-mono text-muted-foreground">
                    {f.isAbandonedDir ? "-" : formatBytes(f.fileSize)}
                  </TableCell>
                  <TableCell className="text-right font-mono text-muted-foreground">
                    {f.modifiedAt ? formatISOTimestamp(f.modifiedAt) : "-"}
                  </TableCell>
                  <TableCell>
                    <div className="text-xs font-mono text-muted-foreground whitespace-nowrap">
                      {t(`preferences.orphanScanPreview.statusLabels.${f.status}`, f.status)}
                      {f.errorMessage ? (
                        <div className="mt-1 text-[11px] text-muted-foreground/80 whitespace-pre-wrap break-all">
                          {incognito.reason(f.errorMessage)}
                        </div>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {runQuery.isLoading && files.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="p-0">
                    <TablePlaceholder rows={4} />
                  </TableCell>
                </TableRow>
              )}
              {!runQuery.isLoading && files.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="p-6 text-center text-muted-foreground">
                    {t("preferences.orphanScanPreview.noItems")}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          {hasMore && (
            <div className="flex items-center justify-between gap-3 p-2 text-xs text-muted-foreground border-t bg-muted/30">
              <span>{t("preferences.orphanScanPreview.showing", { shown: formatCount(files.length), total: formatCount(totalItems) })}</span>
              <Button
                size="sm"
                variant="secondary"
                onClick={handleLoadMore}
                pending={runQuery.isFetching}
              >
                {t("preferences.orphanScanPreview.loadMore")}
              </Button>
            </div>
          )}
        </div>

        {deleteUnavailable && (
          <p className="text-sm text-muted-foreground">
            {run.filesystemMode === "remote"
              ? t("preferences.orphanScanPreview.remoteDeleteUnavailable")
              : t("preferences.orphanScanPreview.localDeleteUnavailable")}
          </p>
        )}

        <DialogFooter className="mt-4 sm:justify-between">
          <div>
            {totalItems > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleExport}
                pending={exportState.phase === "exporting"}
              >
                <Download />
                {exportState.phase === "exporting"
                  ? t("preferences.orphanScanPreview.exporting", { done: formatCount(exportState.done), total: formatCount(totalItems) })
                  : t("preferences.orphanScanPreview.exportCSV")}
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t("preferences.orphanScanPreview.close")}
            </Button>
            <Button
              variant="destructive"
              onClick={handleConfirm}
              pending={confirmMutation.isPending}
              disabled={!loadedRun || loadedRun.status !== "preview_ready" || deleteUnavailable}
            >
              <Trash2 />
              {t("preferences.orphanScanPreview.deleteItems", { count: run.filesFound, items: formatCount(run.filesFound), size: formatBytes(totalSize) })}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
