/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { Skeleton } from "@/components/ui/skeleton"
import { CrossSeedWarning } from "./CrossSeedWarning"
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
import { PROTOTYPE_ON, useDeleteLater, usePrototypeVariant, VariantACheckboxLine, VariantBSwitch, VariantCSecondButton } from "./DeleteLaterPrototype"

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
  onToggleDeleteFilesLock: () => void
  deleteCrossSeeds: boolean
  onDeleteCrossSeedsChange: (checked: boolean) => void
  showBlockCrossSeeds: boolean
  blockCrossSeeds: boolean
  onBlockCrossSeedsChange: (checked: boolean) => void
  crossSeedWarning?: CrossSeedWarningResult | null
  unregisteredWarning?: UnregisteredDeleteWarning | null
  isUnregisteredWarningLoading?: boolean
  onConfirm: () => void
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
  isAllSelected = false,
  previewTorrents = [],
}: DeleteTorrentDialogProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const variant = usePrototypeVariant()
  const later = useDeleteLater(previewTorrents, deleteFiles, open)
  const scheduling = PROTOTYPE_ON && variant !== "C" && later.later
  const crossSeedCount = deleteCrossSeeds ? (crossSeedWarning?.affectedTorrents.length ?? 0) : 0
  const displayCount = count + crossSeedCount
  const isLarge = isAllSelected || displayCount >= LARGE_DELETE
  const shown = previewTorrents.slice(0, 3)
  const notLoaded = Math.max(0, count - previewTorrents.length)

  const title = isAllSelected ? t("deleteDialog.titleSelectAll", { count }) : t("deleteDialog.title", { count: displayCount })
  const description = (
    <>
      {t("deleteDialog.description")}
      {totalSize > 0 && (
        <span className="block mt-2 text-xs text-muted-foreground">
          {t("deleteDialog.totalSize", { size: formattedSize })}
        </span>
      )}
    </>
  )
  const confirmLabel = deleteFiles
    ? t("deleteDialog.deleteCountWithFiles", { count: displayCount })
    : t("deleteDialog.deleteCount", { count: displayCount })
  const body = (
    <>
      {PROTOTYPE_ON && variant === "B" && <VariantBSwitch state={later} />}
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
        checked={deleteFiles}
        onCheckedChange={onDeleteFilesChange}
        isLocked={isDeleteFilesLocked}
        onToggleLock={onToggleDeleteFilesLock}
      />
      {PROTOTYPE_ON && (variant === "A" || variant === "D") && <VariantACheckboxLine state={later} />}
      {crossSeedWarning && (
        <CrossSeedWarning
          affectedTorrents={crossSeedWarning.affectedTorrents}
          uncheckedInstances={crossSeedWarning.uncheckedInstances}
          searchState={crossSeedWarning.searchState}
          hasWarning={crossSeedWarning.hasWarning}
          deleteFiles={deleteFiles}
          deleteCrossSeeds={deleteCrossSeeds}
          onDeleteCrossSeedsChange={onDeleteCrossSeedsChange}
          onSearch={crossSeedWarning.search}
        />
      )}
      {showBlockCrossSeeds && (
        <div className="mt-3 flex items-center gap-2">
          <Checkbox
            id="blockCrossSeeds"
            checked={blockCrossSeeds}
            onCheckedChange={(checked) => onBlockCrossSeedsChange(checked === true)}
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
      title={scheduling ? `Delete ${displayCount} torrent${displayCount === 1 ? "" : "s"} later?` : title}
      description={scheduling ? "qui deletes it when it has seeded enough. You can cancel the schedule until then." : description}
      cancelLabel={t("deleteDialog.cancel")}
      confirmLabel={scheduling ? (later.existing ? "Update schedule" : "Schedule delete") : confirmLabel}
      onConfirm={scheduling ? later.schedule : onConfirm}
      reversible={scheduling}
      confirmDisabled={scheduling && !later.valid}
      secondary={PROTOTYPE_ON && variant === "C"
        ? <VariantCSecondButton state={later} onScheduled={() => onOpenChange(false)} />
        : PROTOTYPE_ON && later.existing
          ? <Button type="button" variant="ghost" onClick={() => { later.cancel(); onOpenChange(false) }}>Cancel scheduled delete</Button>
          : undefined}
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">{body}</div>
    </ConfirmDialog>
  )
}
