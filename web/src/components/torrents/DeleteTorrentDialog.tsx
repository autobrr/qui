/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { Skeleton } from "@/components/ui/skeleton"
import { CrossSeedWarning } from "./CrossSeedWarning"
import { DeleteLaterFields } from "./DeleteLater"
import { useDeleteLater } from "@/hooks/useDeleteLater"
import { DeleteFilesPreference } from "./DeleteFilesPreference"
import { RecentlyUnregisteredWarning } from "./RecentlyUnregisteredWarning"
import type { CrossSeedWarningResult } from "@/hooks/useCrossSeedWarning"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { useTranslation } from "react-i18next"
import type { Torrent, UnregisteredDeleteWarning } from "@/types"
import { AlertTriangle } from "lucide-react"
import { cn } from "@/lib/utils"
import { useIncognito } from "@/lib/incognito"
import {
  countReplacedSchedules,
  hasScheduledDelete,
  ratioNeverReached,
  scheduledDeleteRow,
  sharedScheduledDelete,
  type DeleteLaterTerms
} from "@/lib/scheduled-delete"

const LARGE_DELETE = 10

interface DeleteTorrentDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  count: number
  totalSize: number
  formattedSize: string
  deleteFiles: boolean
  onDeleteFilesChange: (checked: boolean) => void
  isDeleteFilesLocked: boolean
  onToggleDeleteFilesLock: (shown: boolean) => void
  deleteCrossSeeds: boolean
  onDeleteCrossSeedsChange: (checked: boolean) => void
  showBlockCrossSeeds: boolean
  blockCrossSeeds: boolean
  onBlockCrossSeedsChange: (checked: boolean) => void
  crossSeedWarning?: CrossSeedWarningResult | null
  unregisteredWarning?: UnregisteredDeleteWarning | null
  isUnregisteredWarningLoading?: boolean
  onConfirm: () => void
  onScheduleDelete?: (terms: DeleteLaterTerms, deleteFiles: boolean, blockCrossSeeds: boolean) => void
  onCancelScheduledDelete?: () => void
  isAllSelected?: boolean
  previewTorrents?: Torrent[]
}

export function DeleteTorrentDialog({
  open,
  onOpenChange,
  count,
  totalSize,
  formattedSize,
  deleteFiles,
  onDeleteFilesChange,
  isDeleteFilesLocked,
  onToggleDeleteFilesLock,
  deleteCrossSeeds,
  onDeleteCrossSeedsChange,
  showBlockCrossSeeds,
  blockCrossSeeds,
  onBlockCrossSeedsChange,
  crossSeedWarning,
  unregisteredWarning = null,
  isUnregisteredWarningLoading = false,
  onConfirm,
  onScheduleDelete,
  onCancelScheduledDelete,
  isAllSelected = false,
  previewTorrents = [],
}: DeleteTorrentDialogProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const hasAnyScheduled = previewTorrents.some(hasScheduledDelete)
  const allScheduled = previewTorrents.length > 0 && previewTorrents.every(hasScheduledDelete)
  const sharedSchedule = onScheduleDelete ? sharedScheduledDelete(previewTorrents) : undefined
  const deleteLater = useDeleteLater(open, sharedSchedule)
  const scheduling = onScheduleDelete !== undefined && deleteLater.later
  const useSavedScheduleChoices = scheduling && deleteLater.hasSharedSchedule
  const effectiveDeleteFiles = useSavedScheduleChoices ? deleteLater.deleteFiles : deleteFiles
  const handleDeleteFilesChange = (checked: boolean) => {
    if (!useSavedScheduleChoices || isDeleteFilesLocked) onDeleteFilesChange(checked)
    if (useSavedScheduleChoices) deleteLater.setDeleteFiles(checked)
  }
  const effectiveBlockCrossSeeds = useSavedScheduleChoices
    ? deleteLater.blockCrossSeeds
    : (showBlockCrossSeeds && blockCrossSeeds)
  const handleBlockCrossSeedsChange = useSavedScheduleChoices ? deleteLater.setBlockCrossSeeds : onBlockCrossSeedsChange
  const crossSeedCount = deleteCrossSeeds ? (crossSeedWarning?.affectedTorrents.length ?? 0) : 0
  const displayCount = count + crossSeedCount
  const isLarge = isAllSelected || displayCount >= LARGE_DELETE
  const shown = previewTorrents.slice(0, 3)
  const notLoaded = Math.max(0, count - previewTorrents.length)
  const ratioMayNeverFire = deleteLater.terms?.seedingTimeSeconds === undefined && deleteLater.terms?.ratio !== undefined && (
    notLoaded > 0 ||
    previewTorrents.some(ratioNeverReached) ||
    (deleteCrossSeeds && (crossSeedWarning?.affectedTorrents ?? []).some(ratioNeverReached))
  )
  const nextSchedule = scheduling && deleteLater.terms
    ? scheduledDeleteRow(deleteLater.terms, effectiveDeleteFiles, effectiveBlockCrossSeeds)
    : null
  const replacedCount = nextSchedule ? countReplacedSchedules(previewTorrents, nextSchedule) : 0
  const replacedNotice = nextSchedule
    ? isAllSelected
      ? (notLoaded > 0 || replacedCount > 0 ? t("scheduledDelete.replaceSelectAll") : null)
      : (replacedCount > 0 ? t("scheduledDelete.replace", { count: replacedCount }) : null)
    : null

  const scheduleDelete = () => {
    if (!onScheduleDelete || !deleteLater.terms) return
    deleteLater.remember()
    onScheduleDelete(deleteLater.terms, effectiveDeleteFiles, effectiveBlockCrossSeeds)
  }
  const confirm = scheduling
    ? {
      title: t("scheduledDelete.title", { count: displayCount }),
      description: t("scheduledDelete.description"),
      label: allScheduled ? t("scheduledDelete.update") : t("scheduledDelete.confirm"),
      onConfirm: scheduleDelete,
      disabled: deleteLater.terms === null,
    }
    : {
      title: isAllSelected ? t("deleteDialog.titleSelectAll", { count }) : t("deleteDialog.title", { count: displayCount }),
      description: t("deleteDialog.description"),
      label: deleteFiles ? t("deleteDialog.deleteCountWithFiles", { count: displayCount }) : t("deleteDialog.deleteCount", { count: displayCount }),
      onConfirm,
      disabled: false,
    }
  const description = (
    <>
      {confirm.description}
      {totalSize > 0 && (
        <span className="block mt-2 text-xs text-muted-foreground">
          {t("deleteDialog.totalSize", { size: formattedSize })}
        </span>
      )}
    </>
  )
  const body = (
    <>
      {isUnregisteredWarningLoading ? (
        <Skeleton className="h-9 w-full" />
      ) : (
        <RecentlyUnregisteredWarning warning={unregisteredWarning} total={count} />
      )}
      {isLarge && (
        <div className="flex gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <div className="min-w-0">
            {isAllSelected && (
              <p className="font-medium text-destructive">
                {t("deleteDialog.selectAllNotice")}
                {notLoaded > 0 && ` ${t("deleteDialog.notLoaded", { count: notLoaded })}`}
              </p>
            )}
            <ul className={cn("space-y-0.5 text-xs text-muted-foreground", isAllSelected && "mt-2")}>
              {shown.map(torrent => <li key={torrent.hash} className="truncate">{incognito.torrentName(torrent)}</li>)}
              {displayCount > shown.length && <li>{t("deleteDialog.andMore", { more: displayCount - shown.length })}</li>}
            </ul>
          </div>
        </div>
      )}
      <DeleteFilesPreference
        id="deleteFiles"
        checked={effectiveDeleteFiles}
        onCheckedChange={handleDeleteFilesChange}
        isLocked={isDeleteFilesLocked}
        onToggleLock={() => onToggleDeleteFilesLock(effectiveDeleteFiles)}
      />
      {onScheduleDelete && (
        <DeleteLaterFields state={deleteLater} ratioMayNeverFire={ratioMayNeverFire} replacedNotice={replacedNotice} />
      )}
      {crossSeedWarning && (
        <CrossSeedWarning
          affectedTorrents={crossSeedWarning.affectedTorrents}
          uncheckedInstances={crossSeedWarning.uncheckedInstances}
          searchState={crossSeedWarning.searchState}
          hasWarning={crossSeedWarning.hasWarning}
          deleteFiles={effectiveDeleteFiles}
          deleteCrossSeeds={deleteCrossSeeds}
          onDeleteCrossSeedsChange={onDeleteCrossSeedsChange}
          onSearch={crossSeedWarning.search}
        />
      )}
      {showBlockCrossSeeds && (
        <div className="mt-3 flex items-center gap-2">
          <Checkbox
            id="blockCrossSeeds"
            checked={effectiveBlockCrossSeeds}
            onCheckedChange={(checked) => handleBlockCrossSeedsChange(checked === true)}
          />
          <label
            htmlFor="blockCrossSeeds"
            className="text-xs cursor-pointer select-none"
          >
            {t("deleteDialog.blockCrossSeeds")}
          </label>
        </div>
      )}
    </>
  )

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      size="wide"
      title={confirm.title}
      description={description}
      cancelLabel={t("deleteDialog.cancel")}
      confirmLabel={confirm.label}
      onConfirm={confirm.onConfirm}
      reversible={scheduling}
      confirmDisabled={confirm.disabled}
      secondary={onCancelScheduledDelete && hasAnyScheduled ? (
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            onCancelScheduledDelete()
            onOpenChange(false)
          }}
        >
          {t("scheduledDelete.cancel")}
        </Button>
      ) : undefined}
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">{body}</div>
    </ConfirmDialog>
  )
}
