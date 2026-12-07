/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { aboveBottomBar } from "@/components/ui/sonner"
import { instancesQuery } from "@/hooks/useInstances"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useBootDeferred } from "@/lib/boot-defer"
import { isDemo } from "@/lib/demo"
import { useIncognito } from "@/lib/incognito"
import { transferBatchesQueryKey, transferListQuery, transfersApi, type TransferBatch, type TransferBatchSkip } from "@/lib/transfers-api"
import type { InstanceResponse } from "@/types"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useRef } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

const toastId = (id: number) => `transfer-batch-${id}`

function Lines({ lines }: { lines: string[] }) {
  return lines.map(line => <span key={line} className="block">{line}</span>)
}

function EndedLines({ batch }: { batch: TransferBatch }) {
  const { t } = useTranslation("transfers")
  const { reason } = useIncognito()
  const skipReason = (skip: TransferBatchSkip) => {
    switch (skip.kind) {
      case "held":
      case "moving":
      case "incomplete":
      case "other":
        return t(`batch.reasons.${skip.kind}`)
      default:
        return reason(skip.reason)
    }
  }
  const lines = [
    t("batch.transfers", { count: batch.transfers }),
    ...batch.skipped.map(skip => t("batch.skipped", { count: skip.torrents, reason: skipReason(skip) })),
  ]
  if (batch.stopped) lines.push(t("batch.stopped", { count: batch.total - batch.planned }))
  return <Lines lines={lines} />
}

export function TransferBatchToasts(): null {
  const { t, i18n } = useTranslation("transfers")
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const deferred = useBootDeferred()
  const toasterId = useMediaQuery("(min-width: 1024px)") ? undefined : aboveBottomBar
  const shown = useRef(new Map<number, TransferBatch>())
  const boot = useRef<number | null>(null)
  const placed = useRef(toasterId)
  const asked = useRef(0)
  const answered = useRef(0)
  const refresh = () => void queryClient.invalidateQueries({ queryKey: transferBatchesQueryKey })
  const stop = useMutation({ mutationFn: transfersApi.stopBatch, onSettled: refresh })
  const dismissed = useRef(new Set<number>())
  const dismiss = useMutation({
    mutationFn: transfersApi.dismissBatch,
    onError: (_error, id) => {
      dismissed.current.delete(id)
      shown.current.delete(id)
    },
    onSettled: refresh,
  })
  const dismissOnce = (id: number) => {
    if (dismissed.current.has(id)) return
    dismissed.current.add(id)
    dismiss.mutate(id)
  }

  const showLost = (batch: TransferBatch) => {
    toast.warning(t("batch.lost"), {
      id: toastId(batch.id),
      toasterId,
      description: t("batch.lostHint"),
      duration: Infinity,
      closeButton: true,
    })
  }

  const showBatch = (batch: TransferBatch, instances: InstanceResponse[] | undefined) => {
    const id = toastId(batch.id)
    const instanceName = (instanceId: number) => instances?.find(instance => instance.id === instanceId)?.name ?? t("row.unknownInstance", { id: instanceId })
    if (batch.running) {
      toast.loading(t("batch.planning", { planned: batch.planned, total: batch.total }), {
        id,
        toasterId,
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
    const show = batch.skipped.length > 0 || batch.stopped ? toast.warning : toast.success
    show(t("batch.done", { count: batch.started }), {
      id,
      toasterId,
      description: <EndedLines batch={batch} />,
      duration: Infinity,
      closeButton: true,
      action: {
        label: t("dialog.showTransfers"),
        onClick: () => void navigate({ to: "/transfers" }),
      },
      onDismiss: () => dismissOnce(batch.id),
    })
  }

  const list = useQuery({ ...transferListQuery("active", 0), enabled: deferred && !isDemo })
  const held = list.data?.batchIds?.join(",")

  useQuery({
    queryKey: [...transferBatchesQueryKey, held, toasterId],
    queryFn: async () => {
      const mine = ++asked.current
      const answer = await transfersApi.batches()
      await i18n.loadNamespaces("transfers")
      const instances = answer.batches.length > 0 ? await queryClient.ensureQueryData(instancesQuery).catch(() => undefined) : undefined
      if (mine < answered.current) return answer
      answered.current = mine
      const moved = placed.current !== toasterId
      placed.current = toasterId
      const live = new Set(answer.batches.map(batch => batch.id))
      const restarted = boot.current !== null && boot.current !== answer.boot
      boot.current = answer.boot
      for (const [id, last] of shown.current) {
        if (!live.has(id)) {
          if (last.running && restarted) showLost(last)
          else toast.dismiss(toastId(id))
          shown.current.delete(id)
        }
      }
      for (const batch of answer.batches) {
        if (!moved && !batch.running && shown.current.get(batch.id)?.running === false) continue
        shown.current.set(batch.id, batch)
        showBatch(batch, instances)
      }
      return answer
    },
    enabled: deferred && !isDemo && list.isFetched,
    staleTime: 0,
    refetchInterval: query => query.state.data?.batches.some(batch => batch.running) ? 1000 : false,
  })

  return null
}
