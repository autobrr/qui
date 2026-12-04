/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { usePendingIds } from "@/components/kit/use-pending-ids"
import { useIncognito } from "@/lib/incognito"
import { patchCaches } from "@/lib/optimistic"
import { transfersApi, type TransferBulkAction, type TransferBulkRequest, type TransferBulkResult, type TransferList, type TransferRow } from "@/lib/transfers-api"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { stillCancelling, withoutRows } from "./transfer-cache"

export type RowStep = "retry" | "cancel" | "remove"

export interface BulkRun {
  request: TransferBulkRequest
  unfit: number
  rows: readonly TransferRow[]
  drop: (row: TransferRow) => boolean
}

const retryKey = ["transfers", "retry"]
const cancelKey = ["transfers", "cancel"]
const removeKey = ["transfers", "remove"]
const bulkKey = ["transfers", "bulk"]
const listKey = ["transfers", "list"]

export function useTransferActions(rows: readonly TransferRow[], onBulkDone: () => void) {
  const { t } = useTranslation("transfers")
  const queryClient = useQueryClient()
  const incognito = useIncognito()
  const [cancelled, setCancelled] = useState<ReadonlySet<number>>(() => new Set())
  const current = stillCancelling(cancelled, rows)
  if (current !== cancelled) setCancelled(current)
  const markCancelled = (ids: readonly number[]) => setCancelled(prev => new Set([...prev, ...ids]))

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["transfers"] })
  const onError = (error: Error) => toast.error(t("actions.failed", { message: incognito.reason(error.message) }))
  const dropRows = (drop: (row: TransferRow) => boolean, gone: readonly TransferRow[]) =>
    patchCaches<TransferList>(queryClient, listKey, list => withoutRows(list, drop, gone))

  const retry = useMutation({
    mutationKey: retryKey,
    mutationFn: transfersApi.retry,
    onSuccess: () => { toast.success(t("actions.retried")); void refresh() },
    onError,
  })
  const cancel = useMutation({
    mutationKey: cancelKey,
    mutationFn: transfersApi.cancel,
    onSuccess: (_result, id) => {
      markCancelled([id])
      toast.success(t("actions.cancelled"))
      void refresh()
    },
    onError,
  })
  const remove = useMutation({
    mutationKey: removeKey,
    mutationFn: (row: TransferRow) => transfersApi.remove(row.id),
    onMutate: (row) => dropRows(candidate => candidate.id === row.id, [row]),
    onError: (error, _row, rollback) => {
      rollback?.()
      onError(error)
    },
    onSettled: refresh,
  })
  const bulk = useMutation({
    mutationKey: bulkKey,
    mutationFn: ({ request }: BulkRun) => transfersApi.bulk(request),
    onMutate: ({ request, rows: gone, drop }) => request.action === "remove" ? dropRows(drop, gone) : undefined,
    onSuccess: (result, { request, unfit, rows: acted }) => {
      if (request.action === "cancel" && result.failed === 0 && result.skipped === 0) markCancelled("ids" in request ? request.ids : acted.map(row => row.id))
      reportBulk(request.action, { ...result, skipped: result.skipped + unfit })
      onBulkDone()
    },
    onError: (error, _run, rollback) => {
      rollback?.()
      onError(error)
    },
    onSettled: refresh,
  })
  const reportBulk = (action: TransferBulkAction, { done, skipped, failed, reasons }: TransferBulkResult) => {
    const why = reasons.map(reason => incognito.reason(reason)).join(" ")
    const more = [
      skipped > 0 && t("bulk.skipped", { count: skipped }),
      failed > 0 && (why ? t("bulk.failedBecause", { count: failed, reasons: why }) : t("bulk.failed", { count: failed })),
    ].filter(Boolean).join(" ")
    if (done === 0 && failed === 0) toast.info(t("bulk.nothing"))
    else if (failed > 0) toast.error(t(`bulk.done.${action}`, { count: done }), { description: more })
    else if (action !== "remove" || more) toast.success(t(`bulk.done.${action}`, { count: done }), more ? { description: more } : undefined)
  }

  const retrying = usePendingIds(retryKey)
  const cancelRuns = usePendingIds(cancelKey)
  const removing = usePendingIds(removeKey)
  const bulkStep = (id: number): RowStep | null => {
    if (!bulk.isPending) return null
    const { request } = bulk.variables
    return !("ids" in request) || request.ids.includes(id) ? request.action : null
  }
  const runningStep = (id: number): RowStep | null =>
    retrying.has(id) ? "retry" : cancelRuns.has(id) ? "cancel" : removing.has(id) ? "remove" : bulkStep(id)

  return { retry, cancel, remove, bulk, runningStep, cancelled: current }
}
