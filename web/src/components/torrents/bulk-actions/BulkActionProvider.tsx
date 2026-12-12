/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTorrentSelectionContext, useTorrentSelectionSummary } from "@/contexts/TorrentSelectionContext"
import { useCrossSeedBlocklistActions } from "@/hooks/useCrossSeedBlocklistActions"
import { useCrossSeedWarning } from "@/hooks/useCrossSeedWarning"
import { prefetchUnregisteredDeleteWarning, useUnregisteredDeleteWarningQuery } from "@/hooks/useUnregisteredDeleteWarning"
import { usePersistedCrossSeedBlocklist } from "@/hooks/usePersistedCrossSeedBlocklist"
import { useInstancesCapabilities } from "@/hooks/useInstanceCapabilities"
import { useInstanceMetadata } from "@/hooks/useInstanceMetadata"
import { usePersistedDeleteFiles } from "@/hooks/usePersistedDeleteFiles"
import { actionRefetchDelay, failedActionCount, getActionErrorMessage, invalidateInstanceCaches, patchComments, scheduleTorrentListRefetches, showSuccessToast, showTagUpdateError, torrentPropertiesKey, tryAgainAction, updateTags } from "./bulk-action-requests"
import { useTorrentExporter } from "@/hooks/useTorrentExporter"
import { api } from "@/lib/api"
import type { BulkActionCanRun, BulkActionPick } from "@/lib/bulk-actions"
import { beginTorrentEdit, dropTorrentEdit, settleTorrentEdit } from "@/lib/pending-torrent-edits"
import type { DeleteLaterTerms } from "@/lib/scheduled-delete"
import type { TagUpdatePlan } from "@/lib/tag-editor"
import { buildTorrentActionTargets, getTorrentTargetInstanceId, type TorrentActionTarget } from "@/lib/torrent-action-targets"
import { predictRowEdit, tagsPatch } from "@/lib/torrent-edit-predictions"
import { actionTargetInstanceIds, actionTargetRequest, EMPTY_ACTION_TARGET, type ActionTarget } from "@/lib/torrent-selection"
import { anyTorrentHasTag, getTorrentHashesWithTag } from "@/lib/torrent-utils"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { TAG_BASELINE_KEY, tagSelectionRequest, warmTagBaseline } from "../tag-baseline"
import { BulkActionCategoriesContext, BulkActionsContext } from "./bulk-actions-context"
import { canRunBulkAction } from "./bulk-action-availability"
import { useBulkActionCommands } from "./useBulkActionCommands"
import { useBulkDelete } from "./useBulkDelete"
import { buildScheduleDeletePlan, useScheduleDelete } from "./useScheduleDelete"
import { bulkDialogReducer, bulkRequest, CLOSED_DIALOG, deleteRequests, deleteSize, dialogLists, dialogPick, editTargets, isConfirmationDialog, requestInstanceId, resolvePick, type BulkRequestValues, type BulkWarmAction } from "./bulk-action-state"

const BulkActionDialogsComponent = import.meta.env.MODE === "test"
  ? (await import("./BulkActionDialogs")).BulkActionDialogs
  : lazy(() => import("./BulkActionDialogs").then(m => ({ default: m.BulkActionDialogs })))

const EMPTY_INSTANCE_IDS: readonly number[] = []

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
  const { t: translate } = useTranslation()
  const t = useCallback((key: string, options?: Record<string, unknown>) => translate(key, { ns: "torrents", ...options }), [translate])
  const queryClient = useQueryClient()
  const { selection, dispatch: dispatchSelection } = useTorrentSelectionContext()
  const published = useTorrentSelectionSummary()
  const [dialog, dispatch] = useReducer(bulkDialogReducer, CLOSED_DIALOG)

  const checking = useRef<AbortController | null>(null)
  const publishedRef = useRef(published)

  if (!published?.actionTarget.count && dialog !== CLOSED_DIALOG) {
    dispatch({ type: "close" })
  }

  const tmmEnable = useRef(false)
  if (dialog.name === "toggleAutoTMM") {
    tmmEnable.current = dialog.enable
  }

  const instanceId = published?.instanceId ?? -1
  const publishedInstanceIds = published?.instanceIds
  const actionTarget = published?.actionTarget ?? EMPTY_ACTION_TARGET
  const listFacts = published?.listFacts
  const listCapabilities = listFacts?.capabilities
  const crossInstanceTargetIds = useMemo(() => {
    if (instanceId <= 0 || actionTarget.kind !== "ticks" || !actionTarget.targets?.length) {
      return EMPTY_INSTANCE_IDS
    }
    const ids = new Set<number>()
    for (const target of actionTarget.targets) {
      if (target.instanceId > 0 && target.instanceId !== instanceId) {
        ids.add(target.instanceId)
      }
    }
    return ids.size > 0 ? [...ids].sort((left, right) => left - right) : EMPTY_INSTANCE_IDS
  }, [instanceId, actionTarget])
  const capabilityInstanceIds = useMemo(() => {
    if (instanceId < 0) return EMPTY_INSTANCE_IDS
    if (instanceId > 0) {
      if (crossInstanceTargetIds.length > 0) {
        return listCapabilities ? crossInstanceTargetIds : [instanceId, ...crossInstanceTargetIds]
      }
      return [instanceId]
    }
    return publishedInstanceIds
  }, [instanceId, publishedInstanceIds, crossInstanceTargetIds, listCapabilities])
  const { capabilitiesByInstance, activeInstanceIds } = useInstancesCapabilities(capabilityInstanceIds, {
    enabled: instanceId === 0 || crossInstanceTargetIds.length > 0,
  })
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
    publishedRef.current = published
    exportRef.current = exportTorrents
  }, [published, exportTorrents])
  useLayoutEffect(() => () => {
    checking.current?.abort()
    checking.current = null
  }, [selection, instanceId, listFacts?.isSwitching])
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
        action: request.body.requireSingle ? undefined : tryAgainAction(t, () => mutate(request)),
      })
    },
    onSettled: (_data, _error, { body, editTargets }) => {
      if (body.action !== "setComment") return
      editTargets.forEach(target => queryClient.invalidateQueries({ queryKey: torrentPropertiesKey(target), exact: true }))
    },
  })

  const hasActionTarget = useCallback(() => Boolean(publishedRef.current?.actionTarget.count), [])
  const mutateDelete = useBulkDelete(blockCrossSeedHashes, hasActionTarget)
  const { schedule: mutateScheduleDelete, cancel: mutateCancelScheduledDelete } = useScheduleDelete()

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
    if (target) mutate(bulkRequest(values, target))
  }, [mutate])

  const cancelScheduledDelete = useCallback(() => {
    const target = publishedRef.current
    if (target) mutateCancelScheduledDelete(target)
  }, [mutateCancelScheduledDelete])

  const pick = useCallback((pick: BulkActionPick) => {
    const list = publishedRef.current
    if (!list || list.listFacts.isSwitching) return
    const { actionTarget: target, listFacts } = list
    checking.current?.abort()
    checking.current = null
    const outcome = resolvePick(pick, target.count, !!selection.verifiedCount && target.previewTorrents.length < 2)
    if (!outcome) return
    if (outcome.kind === "open") {
      dispatch({ type: "open", dialog: outcome.dialog })
    } else if (outcome.kind === "export") {
      void exportRef.current(target, listFacts.sortField, listFacts.sortOrder)
    } else if (outcome.kind === "cancelScheduledDelete") {
      cancelScheduledDelete()
    } else if (target.kind === "selectAll" && (outcome.pick.action === "recheck" || outcome.pick.action === "reannounce")) {
      const action = outcome.pick.action
      const controller = new AbortController()
      checking.current = controller
      void Promise.resolve(listFacts.verifySingle?.(controller, target)).then(count => {
        if (checking.current !== controller) return
        checking.current = null
        if (!count) toast.error(getActionErrorMessage(t, action, 1))
        else if (count > 1) dispatch({ type: "open", dialog: { name: action } })
        else send({ action, requireSingle: true })
      })
    } else {
      send(outcome.pick)
    }
  }, [send, cancelScheduledDelete, t, selection.verifiedCount])

  const warm = useCallback((action: BulkWarmAction) => {
    const target = publishedRef.current
    if (!target) return
    if (action === "setTags") {
      warmTagBaseline(queryClient, target.instanceId, target.actionTarget)
      return
    }
    prefetchUnregisteredDeleteWarning(queryClient, target.instanceId, target.actionTarget.previewTorrents, selectAllOf(target.actionTarget))
  }, [queryClient])

  const isSwitching = listFacts?.isSwitching ?? false
  const capabilities = useMemo(() => (
    instanceId > 0 && listCapabilities
      ? { ...capabilitiesByInstance, [instanceId]: listCapabilities }
      : capabilitiesByInstance
  ), [instanceId, listCapabilities, capabilitiesByInstance])
  const canRun = useCallback<BulkActionCanRun>((id, target) => canRunBulkAction(id, target, {
    instanceId,
    isSwitching,
    capabilitiesByInstance: capabilities,
    activeInstanceIds,
    pending: { setLocation: isPending, export: isExporting },
  }), [instanceId, isSwitching, capabilities, activeInstanceIds, isPending, isExporting])

  useBulkActionCommands({ onTorrentList: published !== null, getActionTarget: () => publishedRef.current?.actionTarget, canRun, pick })

  const value = useMemo(() => ({ pick, warm, canRun }), [pick, warm, canRun])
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

  const confirmDelete = () => {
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

  const confirmScheduleDelete = (terms: DeleteLaterTerms, scheduleDeleteFiles: boolean, scheduleBlockCrossSeeds: boolean) => {
    if (!published || dialog.name !== "delete") return
    const crossSeeds = dialog.deleteCrossSeeds ? crossSeedWarning.affectedTorrents : []
    dispatch({ type: "close" })
    mutateScheduleDelete(buildScheduleDeletePlan(published, crossSeeds, {
      terms,
      deleteFiles: scheduleDeleteFiles,
      blockCrossSeeds: scheduleBlockCrossSeeds,
    }))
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

      {dialog !== CLOSED_DIALOG && (
        <Suspense fallback={null}>
          <BulkActionDialogsComponent
            dialog={dialog}
            close={close}
            confirm={confirm}
            count={count}
            tmmEnable={tmmEnable.current}
            isDeleteOpen={isDeleteOpen}
            totalDeleteSize={totalDeleteSize}
            deleteFiles={deleteFiles}
            setDeleteFiles={setDeleteFiles}
            isDeleteFilesLocked={isDeleteFilesLocked}
            toggleDeleteFilesLock={toggleDeleteFilesLock}
            onDeleteCrossSeedsChange={(checked) => dispatch({ type: "deleteCrossSeeds", checked })}
            hasCrossSeedTag={hasCrossSeedTag}
            blockCrossSeeds={blockCrossSeeds}
            setBlockCrossSeeds={setBlockCrossSeeds}
            crossSeedWarning={crossSeedWarning}
            unregisteredWarning={unregisteredWarning}
            confirmDelete={confirmDelete}
            confirmScheduleDelete={confirmScheduleDelete}
            confirmCancelScheduledDelete={cancelScheduledDelete}
            actionTarget={actionTarget}
            previewTorrents={previewTorrents}
            lists={lists}
            tagRequest={tagRequest}
            confirmTags={confirmTags}
            send={send}
            allowSubcategories={allowSubcategories}
            isPending={isPending}
            instanceId={instanceId}
            capabilities={listFacts?.capabilities}
            limitInstanceIds={limitInstanceIds}
            confirmSpeedLimits={confirmSpeedLimits}
            singleTorrent={singleTorrent}
            confirmRename={confirmRename}
            onClearSelection={() => dispatchSelection({ type: "clear" })}
          />
        </Suspense>
      )}
    </BulkActionsContext.Provider>
  )
}

function selectAllOf(actionTarget: ActionTarget) {
  return actionTarget.kind === "selectAll" ? actionTarget.selectAll : undefined
}
