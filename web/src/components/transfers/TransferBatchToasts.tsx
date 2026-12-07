/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { instancesQuery } from "@/hooks/useInstances"
import { useBootDeferred } from "@/lib/boot-defer"
import { isDemo } from "@/lib/demo"
import { useIncognito } from "@/lib/incognito"
import { transferBatchesQueryKey, transfersApi, type TransferBatch } from "@/lib/transfers-api"
import type { InstanceResponse } from "@/types"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useRef } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

const toastId = (id: number) => `transfer-batch-${id}`

export function TransferBatchToasts(): null {
  const { t, i18n } = useTranslation("transfers")
  const { reason } = useIncognito()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const deferred = useBootDeferred()
  const shown = useRef(new Set<number>())
  const refresh = () => void queryClient.invalidateQueries({ queryKey: transferBatchesQueryKey })
  const stop = useMutation({ mutationFn: transfersApi.stopBatch, onSettled: refresh })
  const dismiss = useMutation({ mutationFn: transfersApi.dismissBatch, onSettled: refresh })

  const showBatch = (batch: TransferBatch, instances: InstanceResponse[] | undefined) => {
    const id = toastId(batch.id)
    const instanceName = (instanceId: number) => instances?.find(instance => instance.id === instanceId)?.name ?? t("row.unknownInstance", { id: instanceId })
    if (batch.running) {
      toast.loading(t("batch.planning", { planned: batch.planned, total: batch.total }), {
        id,
        description: t("batch.route", { source: instanceName(batch.sourceInstanceId), target: instanceName(batch.targetInstanceId) }),
        duration: Infinity,
        action: {
          label: t("batch.stop"),
          onClick: event => {
            event.preventDefault()
            stop.mutate(batch.id)
          },
        },
      })
      return
    }
    const lines = [
      t("batch.transfers", { count: batch.transfers }),
      ...batch.skipped.map(skip => t("batch.skipped", { count: skip.torrents, reason: reason(skip.reason) })),
    ]
    if (batch.stopped) lines.push(t("batch.stopped", { count: batch.total - batch.planned }))
    const show = batch.skipped.length > 0 || batch.stopped ? toast.warning : toast.success
    show(t("batch.done", { count: batch.started }), {
      id,
      description: lines.map(line => <span key={line} className="block">{line}</span>),
      duration: Infinity,
      closeButton: true,
      action: {
        label: t("dialog.showTransfers"),
        onClick: () => {
          dismiss.mutate(batch.id)
          void navigate({ to: "/transfers" })
        },
      },
      onDismiss: () => dismiss.mutate(batch.id),
    })
  }

  useQuery({
    queryKey: transferBatchesQueryKey,
    queryFn: async () => {
      const answer = await transfersApi.batches()
      await i18n.loadNamespaces("transfers").catch(() => {})
      const instances = answer.batches.length > 0 ? await queryClient.ensureQueryData(instancesQuery).catch(() => undefined) : undefined
      const live = new Set(answer.batches.map(batch => batch.id))
      for (const id of shown.current) {
        if (!live.has(id)) {
          toast.dismiss(toastId(id))
          shown.current.delete(id)
        }
      }
      for (const batch of answer.batches) {
        shown.current.add(batch.id)
        showBatch(batch, instances)
      }
      return answer
    },
    enabled: deferred && !isDemo,
    refetchInterval: query => query.state.data?.batches.some(batch => batch.running) ? 1000 : false,
  })

  return null
}
