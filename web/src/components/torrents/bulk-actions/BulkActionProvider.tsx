/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog"
import { useTorrentSelectionContext, useTorrentSelectionSummary } from "@/contexts/TorrentSelectionContext"
import { useCrossSeedBlocklistActions } from "@/hooks/useCrossSeedBlocklistActions"
import { useCrossSeedWarning } from "@/hooks/useCrossSeedWarning"
import { prefetchUnregisteredDeleteWarning, useUnregisteredDeleteWarningQuery } from "@/hooks/useUnregisteredDeleteWarning"
import { usePersistedCrossSeedBlocklist } from "@/hooks/usePersistedCrossSeedBlocklist"
import { useInstanceMetadata } from "@/hooks/useInstanceMetadata"
import { usePersistedDeleteFiles } from "@/hooks/usePersistedDeleteFiles"
import { actionRefetchDelay, failedActionCount, getActionErrorMessage, invalidateInstanceCaches, patchComments, scheduleTorrentListRefetches, showSuccessToast, showTagUpdateError, torrentPropertiesKey, tryAgainAction, updateTags } from "./bulk-action-requests"
import { useTorrentExporter } from "@/hooks/useTorrentExporter"
import { api } from "@/lib/api"
import { beginTorrentEdit, dropTorrentEdit, settleTorrentEdit } from "@/lib/pending-torrent-edits"
import type { TagUpdatePlan } from "@/lib/tag-editor"
import { buildTorrentActionTargets, getTorrentTargetInstanceId, type TorrentActionTarget } from "@/lib/torrent-action-targets"
import { predictRowEdit, tagsPatch } from "@/lib/torrent-edit-predictions"
import { actionTargetInstanceIds, actionTargetRequest, EMPTY_ACTION_TARGET, type ActionTarget } from "@/lib/torrent-selection"
import { anyTorrentHasTag, getCommonCategory, getCommonSavePath, getTorrentHashesWithTag } from "@/lib/torrent-utils"
import { formatCount } from "@/lib/utils"
import { formatBytes } from "@/lib/utils"
import type { CrossInstanceTorrent } from "@/types"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, type MouseEvent, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { ShareDialog } from "@/components/shares/ShareDialog"
import { TransferDialog } from "@/components/transfers/TransferDialog"
import { DeleteTorrentDialog } from "../DeleteTorrentDialog"
import { TAG_BASELINE_KEY, tagSelectionRequest, warmTagBaseline } from "../tag-baseline"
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
import { BulkActionCategoriesContext, BulkActionsContext } from "./bulk-actions-context"
import { useBulkDelete } from "./useBulkDelete"
import { bulkDialogReducer, bulkRequest, CLOSED_DIALOG, deleteRequests, deleteSize, dialogLists, dialogPick, editTargets, isConfirmationDialog, requestInstanceId, resolvePick, type BulkActionPick, type BulkRequestValues, type BulkWarmAction } from "./bulk-action-state"

type BulkRequest = ReturnType<typeof bulkRequest>

interface TagRequest {
  scope: number
  count: number
  plan: TagUpdatePlan
  editTargets: TorrentActionTarget[]
  request: Parameters<typeof updateTags>[2]
}

interface RenameRequest {
  instanceId: number
  hash: string
  name: string
  editTargets: TorrentActionTarget[]
}

export function BulkActionProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation("torrents")
  const queryClient = useQueryClient()
  const { selection, dispatch: dispatchSelection } = useTorrentSelectionContext()
  const published = useTorrentSelectionSummary()
  const [dialog, dispatch] = useReducer(bulkDialogReducer, CLOSED_DIALOG)

  const publishedRef = useRef(published)
  useLayoutEffect(() => {
    publishedRef.current = published
  }, [published])

  if (!published?.actionTarget.count && dialog !== CLOSED_DIALOG) {
    dispatch({ type: "close" })
  }

  const tmmEnable = useRef(false)
  if (dialog.name === "toggleAutoTMM") {
    tmmEnable.current = dialog.enable
  }

  const instanceId = published?.instanceId ?? -1
  const actionTarget = published?.actionTarget ?? EMPTY_ACTION_TARGET
  const listFacts = published?.listFacts
  const { data: metadata, isLoading: isMetadataLoading } = useInstanceMetadata(Math.max(instanceId, 0), {
    fallbackDelayMs: 1500,
  })
  const lists = useMemo(() => dialogLists(listFacts, metadata, isMetadataLoading), [listFacts, metadata, isMetadataLoading])
  const allowSubcategories = listFacts?.allowSubcategories ?? false
  const categoriesValue = useMemo(
    () => ({ categories: lists.categories, useSubcategories: allowSubcategories }),
    [lists.categories, allowSubcategories]
  )

  const { exportTorrents, isExporting } = useTorrentExporter({ instanceId })
  const exportRef = useRef(exportTorrents)
  useLayoutEffect(() => {
    exportRef.current = exportTorrents
  }, [exportTorrents])
  const {
    deleteFiles,
    setDeleteFiles,
    isLocked: isDeleteFilesLocked,
    toggleLock: toggleDeleteFilesLock,
  } = usePersistedDeleteFiles(false)
  const { blockCrossSeeds, setBlockCrossSeeds } = usePersistedCrossSeedBlocklist(instanceId, false)
  const { blockCrossSeedHashes } = useCrossSeedBlocklistActions(instanceId)
  const crossSeedWarning = useCrossSeedWarning({
    instanceId,
    torrents: actionTarget.previewTorrents,
    selectAll: actionTarget.kind === "selectAll" ? actionTarget.selectAll : undefined,
  })
  const hasCrossSeedTag = useMemo(
    () => anyTorrentHasTag(actionTarget.previewTorrents, "cross-seed") || anyTorrentHasTag(crossSeedWarning.affectedTorrents, "cross-seed"),
    [actionTarget.previewTorrents, crossSeedWarning.affectedTorrents]
  )

  const isDeleteOpen = dialog.name === "delete"
  const unregisteredWarning = useUnregisteredDeleteWarningQuery({
    open: isDeleteOpen,
    instanceId,
    torrents: actionTarget.previewTorrents,
    selectAll: selectAllOf(actionTarget),
  })
  const resetCrossSeedWarning = crossSeedWarning.reset
  useEffect(() => {
    if (!isDeleteOpen) resetCrossSeedWarning()
  }, [isDeleteOpen, resetCrossSeedWarning])

  const { mutate, isPending: isRequestPending, variables: lastRequest } = useMutation({
    mutationFn: ({ scope, body }: BulkRequest) => api.bulkAction(scope, body),
    onMutate: async ({ body, editTargets }) => {
      dispatch({ type: "requestSent", action: body.action })
      const editId = beginTorrentEdit(editTargets, predictRowEdit(body))
      const rollback = body.action === "setComment" ? await patchComments(queryClient, editTargets, body.comment ?? "") : undefined
      return { editId, rollback }
    },
    onSuccess: (_, { body, count }, context) => {
      settleTorrentEdit(context.editId)
      scheduleTorrentListRefetches(queryClient, actionRefetchDelay(body.action))
      showSuccessToast(t, body.action, Math.max(1, count), undefined, "enable" in body ? body.enable : undefined)
      dispatch({ type: "requestSucceeded", action: body.action })
    },
    onError: (error: Error, request, context) => {
      if (context) {
        dropTorrentEdit(context.editId)
        context.rollback?.()
      }
      toast.error(getActionErrorMessage(t, request.body.action, failedActionCount(request.body)), {
        description: error.message || t("actionToasts.unexpectedError"),
        action: tryAgainAction(t, () => mutate(request)),
      })
    },
    onSettled: (_data, _error, { body, editTargets }) => {
      if (body.action !== "setComment") return
      editTargets.forEach(target => queryClient.invalidateQueries({ queryKey: torrentPropertiesKey(target), exact: true }))
    },
  })

  const hasActionTarget = useCallback(() => Boolean(publishedRef.current?.actionTarget.count), [])
  const mutateDelete = useBulkDelete(blockCrossSeedHashes, hasActionTarget)

  const { mutate: mutateTags } = useMutation({
    mutationFn: async ({ scope, plan, request }: TagRequest) => {
      try {
        await updateTags(scope, plan, request)
      } catch (error) {
        await invalidateInstanceCaches(queryClient, scope)
        throw error
      }
    },
    onMutate: ({ plan, editTargets }) => {
      dispatch({ type: "requestSent", action: "setTags" })
      return beginTorrentEdit(editTargets, { kind: "patch", patch: tagsPatch(plan.add, plan.remove) })
    },
    onSuccess: (_, { count }, editId) => {
      settleTorrentEdit(editId)
      scheduleTorrentListRefetches(queryClient, 1000)
      toast.success(t("actionToasts.updatedTags", { count: Math.max(1, count) }))
    },
    onError: (error: Error, request, editId) => {
      if (editId !== undefined) dropTorrentEdit(editId)
      showTagUpdateError(t, error, request.count, () => mutateTags(request))
    },
    onSettled: () => queryClient.removeQueries({ queryKey: TAG_BASELINE_KEY }),
  })

  const { mutate: mutateRename } = useMutation({
    mutationFn: ({ instanceId, hash, name }: RenameRequest) => api.renameTorrent(instanceId, hash, name),
    onMutate: ({ name, editTargets }) => {
      dispatch({ type: "requestSent", action: "renameTorrent" })
      return beginTorrentEdit(editTargets, { kind: "patch", patch: () => ({ name }) })
    },
    onSuccess: (_, { name }, editId) => {
      settleTorrentEdit(editId)
      scheduleTorrentListRefetches(queryClient, 750)
      toast.success(t("actionToasts.renameTorrentSuccess", { name }))
    },
    onError: (error: Error, request, editId) => {
      if (editId !== undefined) dropTorrentEdit(editId)
      toast.error(t("actionToasts.renameTorrentFailed", { error: error.message }), {
        action: tryAgainAction(t, () => mutateRename(request)),
      })
    },
  })

  const isPending = isRequestPending && lastRequest?.body.action === "setLocation"

  const send = useCallback((values: BulkRequestValues) => {
    const target = publishedRef.current
    if (target) {
      mutate(bulkRequest(values, target))
    }
  }, [mutate])

  const pick = useCallback((pick: BulkActionPick) => {
    const target = publishedRef.current
    if (!target) return
    const outcome = resolvePick(pick, target.actionTarget.count)
    if (outcome.kind === "open") {
      dispatch({ type: "open", dialog: outcome.dialog })
    } else if (outcome.kind === "export") {
      void exportRef.current(target.actionTarget, target.listFacts.sortField, target.listFacts.sortOrder)
    } else {
      send(outcome.pick)
    }
  }, [send])

  const warm = useCallback((action: BulkWarmAction) => {
    const target = publishedRef.current
    if (!target) return
    if (action === "setTags") {
      warmTagBaseline(queryClient, target.instanceId, target.actionTarget)
      return
    }
    prefetchUnregisteredDeleteWarning(queryClient, target.instanceId, target.actionTarget.previewTorrents, selectAllOf(target.actionTarget))
  }, [queryClient])

  const value = useMemo(() => ({ pick, warm, isPending, isExporting }), [pick, warm, isPending, isExporting])
  const count = actionTarget.count
  const { previewTorrents } = actionTarget
  const close = useCallback((open: boolean) => {
    if (!open) dispatch({ type: "close" })
  }, [])
  const confirm = () => {
    if (isConfirmationDialog(dialog)) send(dialogPick(dialog))
  }

  const confirmTags = (plan: TagUpdatePlan) => {
    if (!published) return
    if (plan.add.length === 0 && plan.remove.length === 0) {
      dispatch({ type: "close" })
      return
    }
    const request = { instanceIds: published.instanceIds, ...actionTargetRequest(published.actionTarget) }
    mutateTags({ scope: requestInstanceId(published), count: published.actionTarget.count, plan, editTargets: editTargets(published), request })
  }

  const confirmSpeedLimits = (uploadLimit: number, downloadLimit: number) => {
    if (!published) return
    dispatch({ type: "close" })
    if (uploadLimit >= 0) mutate(bulkRequest({ action: "setUploadLimit", uploadLimit }, published))
    if (downloadLimit >= 0) mutate(bulkRequest({ action: "setDownloadLimit", downloadLimit }, published))
  }

  const confirmRename = (name: string) => {
    const torrent = previewTorrents[0]
    if (!torrent?.hash) return
    const trimmed = name.trim()
    if (!trimmed) {
      toast.error(t("actionToasts.renameTorrentEmpty"))
      return
    }
    mutateRename({ instanceId: getTorrentTargetInstanceId(torrent, instanceId), hash: torrent.hash, name: trimmed, editTargets: buildTorrentActionTargets([torrent], instanceId) })
  }

  const confirmDelete = (event: MouseEvent) => {
    event.preventDefault()
    if (!published || dialog.name !== "delete") return
    const { deleteCrossSeeds } = dialog
    const crossSeedTargets = deleteCrossSeeds ? buildTorrentActionTargets(crossSeedWarning.affectedTorrents, instanceId) : []
    const block = hasCrossSeedTag && blockCrossSeeds ? {
      hashes: [...getTorrentHashesWithTag(actionTarget.previewTorrents, "cross-seed"), ...(deleteCrossSeeds ? getTorrentHashesWithTag(crossSeedWarning.affectedTorrents, "cross-seed") : [])],
      targets: [...buildTorrentActionTargets(actionTarget.previewTorrents, instanceId), ...crossSeedTargets],
    } : undefined
    const requests = deleteRequests(published, crossSeedTargets, deleteFiles).map(request => ({
      ...request,
      editId: beginTorrentEdit(request.editTargets, predictRowEdit(request.body)),
    }))
    dispatch({ type: "close" })
    dispatchSelection({ type: "clear" })
    mutateDelete({ instanceId, block, requests, selection })
  }

  const totalDeleteSize = useMemo(() => published ? deleteSize(published) : 0, [published])
  const tagRequest = useMemo(() => tagSelectionRequest(instanceId, actionTarget), [instanceId, actionTarget])
  const limitInstanceIds = useMemo(() => actionTargetInstanceIds(actionTarget, instanceId), [actionTarget, instanceId])
  const singleTorrent = previewTorrents.length === 1 ? previewTorrents[0] : undefined

  return (
    <BulkActionsContext.Provider value={value}>
      <BulkActionCategoriesContext.Provider value={categoriesValue}>
        {children}
      </BulkActionCategoriesContext.Provider>

      <Dialog open={dialog.name === "recheck"} onOpenChange={close}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("recheckDialog.title", { count, total: formatCount(count) })}</DialogTitle>
            <DialogDescription>
              {t("recheckDialog.description", { count })}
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
            <DialogTitle>{t("reannounceDialog.title", { count, total: formatCount(count) })}</DialogTitle>
            <DialogDescription>
              {t("reannounceDialog.description", { count })}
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
        enable={tmmEnable.current}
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
        deleteCrossSeeds={isDeleteOpen && dialog.deleteCrossSeeds}
        onDeleteCrossSeedsChange={(checked) => dispatch({ type: "deleteCrossSeeds", checked })}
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
        selectionRequest={tagRequest}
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
        capabilities={listFacts?.capabilities}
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
        instanceId={(singleTorrent as CrossInstanceTorrent | undefined)?.instanceId ?? instanceId}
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
          onStarted={() => dispatchSelection({ type: "clear" })}
          sourceInstanceId={(singleTorrent as CrossInstanceTorrent).instanceId ?? instanceId}
          hash={singleTorrent.hash}
          name={singleTorrent.name}
        />
      )}

      {dialog.name === "share" && (
        <ShareDialog
          open
          onOpenChange={close}
          instanceId={(previewTorrents[0] as CrossInstanceTorrent | undefined)?.instanceId ?? instanceId}
          torrents={previewTorrents.map(({ hash, name }) => ({ hash, name }))}
        />
      )}
    </BulkActionsContext.Provider>
  )
}

function selectAllOf(actionTarget: ActionTarget) {
  return actionTarget.kind === "selectAll" ? actionTarget.selectAll : undefined
}
