/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useCallback, useRef } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { toastWithUndo } from "@/components/kit/toast-with-undo"
import type { TorrentSelectionSummary } from "@/contexts/TorrentSelectionContext"
import { api } from "@/lib/api"
import { ALL_INSTANCES_ID } from "@/lib/instances"
import { beginTorrentEdit, dropTorrentEdit, settleTorrentEdit, torrentEditKey } from "@/lib/pending-torrent-edits"
import {
  buildUndoScheduledDeleteSteps,
  describeScheduledDeleteTerms,
  scheduledDeleteRow,
  type DeleteLaterTerms,
  type ScheduledDeleteUndoEntry
} from "@/lib/scheduled-delete"
import { buildTorrentActionTargets, getTorrentTargetInstanceId, type TorrentActionTarget } from "@/lib/torrent-action-targets"
import { predictRowEdit } from "@/lib/torrent-edit-predictions"
import type { ScheduledDeleteRow, Torrent } from "@/types"
import { scheduleTorrentListRefetches } from "./bulk-action-requests"
import { cancelScheduledDeleteRequest, deleteRequests, requestInstanceId, type CancelScheduledDeleteRequest, type DeleteRequest } from "./bulk-action-state"

interface SchedulePlan {
  requests: (DeleteRequest & { editId: number; undo?: ScheduledDeleteUndoEntry[] })[]
  terms: DeleteLaterTerms
  deleteFiles: boolean
  pageInstanceId: number
}

interface UndoPlan {
  entries: ScheduledDeleteUndoEntry[]
  pageInstanceId: number
  generation: number
}

type CancelPlan = CancelScheduledDeleteRequest & { editId: number }

function resolveUndoEntries(
  targets: readonly TorrentActionTarget[],
  selectedByKey: ReadonlyMap<string, ScheduledDeleteRow | undefined>
): ScheduledDeleteUndoEntry[] | undefined {
  if (targets.length === 0) return undefined
  const entries: ScheduledDeleteUndoEntry[] = []
  for (const target of targets) {
    const key = torrentEditKey(target.instanceId, target.hash)
    if (!selectedByKey.has(key)) return undefined
    entries.push({ target, previous: selectedByKey.get(key) })
  }
  return entries
}

export function buildScheduleDeletePlan(
  published: TorrentSelectionSummary,
  crossSeeds: Torrent[],
  options: { terms: DeleteLaterTerms; deleteFiles: boolean; blockCrossSeeds: boolean }
): SchedulePlan {
  const { instanceId, actionTarget } = published
  const { terms, deleteFiles, blockCrossSeeds } = options
  const crossSeedTargets = buildTorrentActionTargets(crossSeeds, instanceId)
  const selectedByKey = actionTarget.kind === "ticks"
    ? new Map(actionTarget.previewTorrents.map(torrent => [
      torrentEditKey(getTorrentTargetInstanceId(torrent, instanceId), torrent.hash),
      torrent.scheduled_delete,
    ]))
    : undefined
  const planned = deleteRequests(published, crossSeedTargets, deleteFiles)
  const undoByRequest = planned.map(request => selectedByKey ? resolveUndoEntries(request.editTargets, selectedByKey) : undefined)
  const undoKnown = undoByRequest.every(entries => entries !== undefined)
  const requests = planned.map((request, index) => {
    const body = {
      ...request.body,
      action: "scheduleDelete" as const,
      seedingTimeSeconds: terms.seedingTimeSeconds,
      ratio: terms.ratio,
      blockCrossSeeds,
    }
    const undo = undoKnown ? undoByRequest[index] : undefined
    return { ...request, scope: requestInstanceId(published, body.targets), body, editId: beginTorrentEdit(request.editTargets, predictRowEdit(body)), undo }
  })
  return { requests, terms, deleteFiles, pageInstanceId: instanceId }
}

export function useScheduleDelete() {
  const { t } = useTranslation("torrents")
  const queryClient = useQueryClient()
  const generationByKey = useRef(new Map<string, { instanceId: number; generation: number }>())
  const nextGeneration = useRef(1)

  const stampTargets = useCallback((targets: readonly TorrentActionTarget[], selectAllScope?: number) => {
    const generation = nextGeneration.current++
    for (const [key, stamp] of generationByKey.current) {
      if (selectAllScope === ALL_INSTANCES_ID || stamp.instanceId === selectAllScope) generationByKey.current.delete(key)
    }
    for (const target of targets) {
      generationByKey.current.set(torrentEditKey(target.instanceId, target.hash), { instanceId: target.instanceId, generation })
    }
    return generation
  }, [])

  const triggerReload = () => {
    void queryClient.refetchQueries({ queryKey: ["torrents-list"], exact: false, type: "active" })
  }

  const reportFailure = (
    error: unknown,
    options: { reload: boolean; title: string; withClockNote?: boolean }
  ) => {
    const reason = (error instanceof Error && error.message) || t("actionToasts.unexpectedError")
    if (options.reload) triggerReload()
    const description = options.withClockNote ? `${reason} ${t("scheduledDelete.clockMarksScheduled")}` : reason
    toast.error(options.title, { description })
  }

  const { mutate: undo } = useMutation({
    mutationFn: async ({ entries, pageInstanceId, generation }: UndoPlan) => {
      const isCurrent = ({ target }: ScheduledDeleteUndoEntry) => generationByKey.current.get(torrentEditKey(target.instanceId, target.hash))?.generation === generation
      const current = entries.filter(isCurrent)
      if (current.length === 0) return
      const steps = buildUndoScheduledDeleteSteps(current, pageInstanceId).map(step => ({
        ...step,
        editId: beginTorrentEdit(step.targets, predictRowEdit(step.body)),
      }))
      const unsettled = new Set(steps.map(step => step.editId))
      try {
        for (const step of steps) {
          const live = current.filter(entry => step.targets.includes(entry.target) && isCurrent(entry))
          let request = step
          if (live.length < step.targets.length) {
            unsettled.delete(step.editId)
            dropTorrentEdit(step.editId)
            if (live.length === 0) continue
            const [rebuilt] = buildUndoScheduledDeleteSteps(live, pageInstanceId)
            request = { ...rebuilt, editId: beginTorrentEdit(rebuilt.targets, predictRowEdit(rebuilt.body)) }
            unsettled.add(request.editId)
          }
          const { scope, body, editId } = request
          try {
            await api.bulkAction(scope, body)
          } catch (error) {
            unsettled.forEach(dropTorrentEdit)
            unsettled.clear()
            reportFailure(error, {
              reload: scope === ALL_INSTANCES_ID || steps.length > 1,
              title: t("scheduledDelete.undoFailed"),
            })
            throw error
          }
          unsettled.delete(editId)
          settleTorrentEdit(editId)
        }
      } finally {
        unsettled.forEach(dropTorrentEdit)
        scheduleTorrentListRefetches(queryClient, 1000)
      }
    },
  })

  const { mutate: schedule } = useMutation({
    mutationFn: async ({ requests, terms, deleteFiles, pageInstanceId }: SchedulePlan) => {
      const unsettled = new Set(requests.map(request => request.editId))
      const description = describeScheduledDeleteTerms(t, scheduledDeleteRow(terms, deleteFiles))
      const generation = stampTargets(requests.flatMap(request => request.editTargets), requests.find(request => request.body.selectAll === true)?.scope)
      try {
        for (const { scope, body, count, editId, undo: undoEntries } of requests) {
          try {
            await api.bulkAction(scope, body)
          } catch (error) {
            unsettled.forEach(dropTorrentEdit)
            unsettled.clear()
            const partial = scope === ALL_INSTANCES_ID
            reportFailure(error, {
              reload: partial,
              title: partial ? t("scheduledDelete.partlyFailed") : t("scheduledDelete.failed", { count: Math.max(1, count) }),
              withClockNote: partial,
            })
            throw error
          }
          unsettled.delete(editId)
          settleTorrentEdit(editId)
          const message = t("scheduledDelete.scheduled", { count: Math.max(1, count) })
          if (undoEntries && undoEntries.length > 0) {
            let undone = false
            toastWithUndo(message, () => {
              if (undone) return
              undone = true
              undo({ entries: undoEntries, pageInstanceId, generation })
            }, description)
          } else {
            toast.success(message, { description })
          }
        }
      } finally {
        unsettled.forEach(dropTorrentEdit)
        scheduleTorrentListRefetches(queryClient, 1000)
      }
    },
  })

  const { mutate: cancelMutation } = useMutation({
    mutationFn: async ({ scope, body, count, editTargets, editId }: CancelPlan) => {
      stampTargets(editTargets, body.selectAll === true ? scope : undefined)
      try {
        await api.bulkAction(scope, body)
      } catch (error) {
        dropTorrentEdit(editId)
        const partial = scope === ALL_INSTANCES_ID
        reportFailure(error, {
          reload: partial,
          title: partial
            ? t("scheduledDelete.cancelPartlyFailed")
            : t("scheduledDelete.cancelFailed", { count: count === "unknown" ? Math.max(1, editTargets.length) : Math.max(1, count) }),
          withClockNote: partial,
        })
        throw error
      } finally {
        scheduleTorrentListRefetches(queryClient, 1000)
      }
      settleTorrentEdit(editId)
      const message = count === "unknown"
        ? t("scheduledDelete.cancelledSelectAll")
        : t("scheduledDelete.cancelled", { count: Math.max(1, count) })
      toast.success(message, { description: t("scheduledDelete.crossSeedsAllowed") })
    },
  })

  const cancel = useCallback((published: TorrentSelectionSummary) => {
    const request = cancelScheduledDeleteRequest(published)
    if (!request) return
    cancelMutation({ ...request, editId: beginTorrentEdit(request.editTargets, predictRowEdit(request.body)) })
  }, [cancelMutation])

  return { schedule, cancel }
}
