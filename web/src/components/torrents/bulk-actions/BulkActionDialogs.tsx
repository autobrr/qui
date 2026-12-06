/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ShareDialog } from "@/components/shares/ShareDialog"
import { TransferDialog } from "@/components/transfers/TransferDialog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog"
import { formatBytes } from "@/lib/utils"
import type { ActionTarget } from "@/lib/torrent-selection"
import { getCommonCategory, getCommonSavePath } from "@/lib/torrent-utils"
import type { Category, InstanceCapabilities, Torrent, UnregisteredDeleteWarning } from "@/types"
import { useTranslation } from "react-i18next"
import { DeleteTorrentDialog } from "../DeleteTorrentDialog"
import {
  RenameTorrentDialog,
  SetCategoryDialog,
  SetCommentDialog,
  SetLocationDialog,
  ShareLimitDialog,
  SpeedLimitsDialog,
  TagEditorDialog,
  TmmConfirmDialog
} from "../TorrentDialogs"
import type { TagUpdatePlan } from "@/lib/tag-editor"
import type { BulkDialog, BulkRequestValues } from "./bulk-action-state"
import type { CrossSeedWarningResult } from "@/hooks/useCrossSeedWarning"
import type { TagSelectionRequest } from "../tag-baseline"
import type { MouseEvent } from "react"

export interface BulkActionDialogsProps {
  dialog: BulkDialog
  close: (open: boolean) => void
  confirm: () => void
  count: number
  tmmEnable: boolean
  isDeleteOpen: boolean
  totalDeleteSize: number
  deleteFiles: boolean
  setDeleteFiles: (value: boolean) => void
  isDeleteFilesLocked: boolean
  toggleDeleteFilesLock: () => void
  onDeleteCrossSeedsChange: (checked: boolean) => void
  hasCrossSeedTag: boolean
  blockCrossSeeds: boolean
  setBlockCrossSeeds: (value: boolean) => void
  crossSeedWarning: CrossSeedWarningResult
  unregisteredWarning: { warning: UnregisteredDeleteWarning | null; isLoading: boolean }
  confirmDelete: (event: MouseEvent) => void
  actionTarget: ActionTarget
  previewTorrents: Torrent[]
  lists: {
    tags: string[]
    categories: Record<string, Category>
    isLoadingTags: boolean
    isLoadingCategories: boolean
  }
  tagRequest: TagSelectionRequest | null
  confirmTags: (plan: TagUpdatePlan) => void
  send: (values: BulkRequestValues) => void
  allowSubcategories: boolean
  isPending: boolean
  instanceId: number
  capabilities?: InstanceCapabilities
  limitInstanceIds?: number[]
  confirmSpeedLimits: (uploadLimit: number, downloadLimit: number) => void
  singleTorrent?: Torrent
  confirmRename: (name: string) => void
  onClearSelection: () => void
}

function torrentInstanceId(torrent: Torrent | undefined, fallback: number): number {
  return torrent && "instanceId" in torrent && typeof torrent.instanceId === "number" ? torrent.instanceId : fallback
}

export function BulkActionDialogs({
  dialog,
  close,
  confirm,
  count,
  tmmEnable,
  isDeleteOpen,
  totalDeleteSize,
  deleteFiles,
  setDeleteFiles,
  isDeleteFilesLocked,
  toggleDeleteFilesLock,
  onDeleteCrossSeedsChange,
  hasCrossSeedTag,
  blockCrossSeeds,
  setBlockCrossSeeds,
  crossSeedWarning,
  unregisteredWarning,
  confirmDelete,
  actionTarget,
  previewTorrents,
  lists,
  tagRequest,
  confirmTags,
  send,
  allowSubcategories,
  isPending,
  instanceId,
  capabilities,
  limitInstanceIds,
  confirmSpeedLimits,
  singleTorrent,
  confirmRename,
  onClearSelection,
}: BulkActionDialogsProps) {
  const { t } = useTranslation("torrents")

  return (
    <>
      <Dialog open={dialog.name === "recheck"} onOpenChange={close}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("recheckDialog.title", { count })}</DialogTitle>
            <DialogDescription>
              {t("recheckDialog.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => close(false)}>
              {t("recheckDialog.cancel")}
            </Button>
            <Button onClick={confirm}>
              {t("recheckDialog.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog.name === "reannounce"} onOpenChange={close}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("reannounceDialog.title", { count })}</DialogTitle>
            <DialogDescription>
              {t("reannounceDialog.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => close(false)}>
              {t("reannounceDialog.cancel")}
            </Button>
            <Button onClick={confirm}>
              {t("reannounceDialog.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TmmConfirmDialog
        open={dialog.name === "toggleAutoTMM"}
        onOpenChange={close}
        count={count}
        enable={tmmEnable}
        onConfirm={confirm}
      />

      <DeleteTorrentDialog
        open={isDeleteOpen}
        onOpenChange={close}
        count={count}
        totalSize={totalDeleteSize}
        formattedSize={formatBytes(totalDeleteSize)}
        deleteFiles={deleteFiles}
        onDeleteFilesChange={setDeleteFiles}
        isDeleteFilesLocked={isDeleteFilesLocked}
        onToggleDeleteFilesLock={toggleDeleteFilesLock}
        deleteCrossSeeds={dialog.name === "delete" && dialog.deleteCrossSeeds}
        onDeleteCrossSeedsChange={onDeleteCrossSeedsChange}
        showBlockCrossSeeds={hasCrossSeedTag}
        blockCrossSeeds={blockCrossSeeds}
        onBlockCrossSeedsChange={setBlockCrossSeeds}
        crossSeedWarning={crossSeedWarning}
        unregisteredWarning={unregisteredWarning.warning}
        isUnregisteredWarningLoading={unregisteredWarning.isLoading}
        onConfirm={confirmDelete}
        isAllSelected={actionTarget.kind === "selectAll"}
        previewTorrents={actionTarget.previewTorrents}
      />

      <TagEditorDialog
        open={dialog.name === "setTags"}
        onOpenChange={close}
        availableTags={lists.tags}
        selectedTorrents={previewTorrents}
        hashCount={count}
        selectionRequest={tagRequest ?? undefined}
        onConfirm={confirmTags}
        isLoadingTags={lists.isLoadingTags}
      />

      <SetCategoryDialog
        open={dialog.name === "setCategory"}
        onOpenChange={close}
        availableCategories={lists.categories}
        hashCount={count}
        onConfirm={(category) => send({ action: "setCategory", category })}
        initialCategory={getCommonCategory(previewTorrents)}
        isLoadingCategories={lists.isLoadingCategories}
        useSubcategories={allowSubcategories}
      />

      <SetLocationDialog
        open={dialog.name === "setLocation"}
        onOpenChange={close}
        hashCount={count}
        onConfirm={(location) => send({ action: "setLocation", location })}
        isPending={isPending}
        initialLocation={getCommonSavePath(previewTorrents)}
        instanceId={instanceId}
        capabilities={capabilities}
      />

      <ShareLimitDialog
        open={dialog.name === "setShareLimit"}
        onOpenChange={close}
        hashCount={count}
        torrents={previewTorrents}
        onConfirm={(ratioLimit, seedingTimeLimit, inactiveSeedingTimeLimit, shareLimitAction, shareLimitsMode) => send({ action: "setShareLimit", ratioLimit, seedingTimeLimit, inactiveSeedingTimeLimit, shareLimitAction, shareLimitsMode })}
        instanceIds={limitInstanceIds}
      />

      <SpeedLimitsDialog
        open={dialog.name === "setSpeedLimits"}
        onOpenChange={close}
        hashCount={count}
        torrents={previewTorrents}
        onConfirm={confirmSpeedLimits}
      />

      <SetCommentDialog
        open={dialog.name === "setComment"}
        onOpenChange={close}
        hashCount={count}
        instanceId={torrentInstanceId(singleTorrent, instanceId)}
        torrentHash={singleTorrent?.hash}
        onConfirm={(comment) => send({ action: "setComment", comment })}
      />

      <RenameTorrentDialog
        open={dialog.name === "renameTorrent"}
        onOpenChange={close}
        currentName={previewTorrents[0]?.name}
        onConfirm={confirmRename}
      />

      {dialog.name === "transfer" && singleTorrent && (
        <TransferDialog
          open
          onOpenChange={close}
          onStarted={onClearSelection}
          sourceInstanceId={torrentInstanceId(singleTorrent, instanceId)}
          hash={singleTorrent.hash}
          name={singleTorrent.name}
        />
      )}

      {dialog.name === "share" && (
        <ShareDialog
          open
          onOpenChange={close}
          instanceId={torrentInstanceId(previewTorrents[0], instanceId)}
          torrents={previewTorrents.map(({ hash, name }) => ({ hash, name }))}
        />
      )}
    </>
  )
}
